import { categories } from '@bossok/contracts';
import { randomUUID } from 'node:crypto';
import type { Database } from '../../infrastructure/database/index.js';
import type { Expense, ExpenseInput, ExpenseChangeInput, ExpenseEditInput, RefundInput, ExpenseChange, Balances, Category, MonthlySummary } from '@bossok/contracts';
import { HttpError } from '../../http/errors.js';
import { createBudgets, businessDate } from './budget.js';
const netAmount = 'amount-COALESCE((SELECT sum(refund_amount) FROM expense_changes WHERE expense_id=expenses.id),0)';
const select = 'SELECT id,request_id AS "requestId",amount,category,spent_on AS "spentOn",note,created_at AS "createdAt",budget_applicable AS "budgetApplicable",unapproved,approval_id AS "approvalId",CASE WHEN approval_id IS NOT NULL THEN CASE WHEN unapproved=1 THEN GREATEST(0,amount-COALESCE((SELECT sum(amount) FROM approval_credits WHERE expense_id=expenses.id AND spent_on=expenses.spent_on),0)) ELSE 0 END ELSE CASE WHEN unapproved=1 THEN amount ELSE 0 END END AS "unapprovedAmount",version,deleted_at AS "deletedAt",COALESCE((SELECT sum(refund_amount) FROM expense_changes WHERE expense_id=expenses.id),0) AS refunded FROM expenses';
function dto(row: Expense, startDate: string | null): Expense {
  // 首次预算当日生效，也覆盖设置前录入的同日消费。
  return { ...row, budgetApplicable: !!startDate && row.spentOn >= startDate, unapproved: row.deletedAt === null && (row.approvalId ? row.unapprovedAmount > 0 : !!row.unapproved), unapprovedAmount: row.deletedAt === null ? row.unapprovedAmount : 0 };
}
export function createLedger(db: Database, budgets: ReturnType<typeof createBudgets>, now: () => number) {
  async function netEntries(relationshipId: string, month: string, startDate: string | null) {
    return await db.all(`SELECT ${netAmount} AS amount,category,spent_on FROM expenses WHERE deleted_at IS NULL AND relationship_id=$1 AND substr(spent_on,1,7)=$2 AND spent_on>=$3`, relationshipId, month, startDate ?? '9999-12-31') as {amount: number;category: Category;spent_on: string}[];
  }
  async function summary(relationshipId: string, month: string): Promise<MonthlySummary> {
    const today = businessDate(now()), first = `${month}-01`;
    const nextMonth = new Date(`${first}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const nextMonthStart = nextMonth.toISOString().slice(0,10);
    const end = today < nextMonthStart ? today : nextMonthStart;
    const result: MonthlySummary = {month, startDate:null, endDate:null, eligibleDays:0, metDays:0, budgetTotal:0, countedSpent:0, totalSpent:0, surplus:null, categories:categories.map(category=>({category,amount:0,countedAmount:0}))};
    if (first >= end) return result;

    return db.readSnapshot(async () => {
      const versions = await budgets.dailyVersions(relationshipId, first, end);
      if (!versions.length) return result;
      const start = versions[0].effectiveDate > first ? versions[0].effectiveDate : first;
      const rows = await db.all(`
        SELECT spent_on,category,sum(${netAmount})::bigint AS amount
        FROM expenses
        WHERE relationship_id=$1 AND spent_on>=$2 AND spent_on<$3 AND deleted_at IS NULL
        GROUP BY spent_on,category
        ORDER BY spent_on,category
      `, relationshipId, start, end) as { spent_on: string; category: Category; amount: number }[];
      const cursor = new Date(`${start}T00:00:00Z`);
      let versionIndex = 0, rowIndex = 0;
      result.startDate = start;
      for (let date = start; date < end; cursor.setUTCDate(cursor.getUTCDate() + 1), date = cursor.toISOString().slice(0,10)) {
        while (versions[versionIndex + 1]?.effectiveDate <= date) versionIndex++;
        const daily = versions[versionIndex];
        let spent = 0;
        while (rows[rowIndex]?.spent_on === date) {
          const row = rows[rowIndex++];
          const category = result.categories.find(c => c.category === row.category)!;
          category.amount += row.amount;
          result.totalSpent += row.amount;
          if (daily.categories.includes(row.category)) {
            category.countedAmount += row.amount;
            spent += row.amount;
          }
        }
        result.endDate = date;
        result.eligibleDays++;
        result.budgetTotal += daily.amount;
        result.countedSpent += spent;
        if (spent <= daily.amount) result.metDays++;
      }
      result.surplus = result.budgetTotal - result.countedSpent;
      return result;
    });
  }
  function balances(relationshipId: string, date: string): Promise<Balances> {
    return db.readSnapshot(() => readBalances(relationshipId, date));
  }
  async function readBalances(relationshipId: string, date: string): Promise<Balances> {
    const budget = await budgets.snapshot(relationshipId, date);
    const rows = await netEntries(relationshipId,date.slice(0,7),budget.startDate);
    const dailySpent = rows.filter(r => r.spent_on === date && budget.daily?.categories.includes(r.category as Category)).reduce((sum,r) => sum+r.amount, 0);
    const monthlySpent = rows.reduce((sum,r) => sum+r.amount, 0);
    const commitments = date === businessDate(now()) ? await db.all("SELECT amount,category FROM approvals WHERE relationship_id=$1 AND spent_on=$2 AND status='approved' AND kind='purchase'", relationshipId, date) as { amount: number; category: Category }[] : [];
    const dailyCommitted = commitments.filter(r => budget.daily?.categories.includes(r.category)).reduce((sum,r) => sum+r.amount,0);
    const monthlyCommitted = commitments.reduce((sum,r) => sum+r.amount,0);
    return { budget, dailySpent, monthlySpent, dailyCommitted, monthlyCommitted, dailyAvailable: budget.daily ? budget.daily.amount-dailySpent-dailyCommitted : null, monthlyAvailable: budget.monthly ? budget.monthly.amount-monthlySpent-monthlyCommitted : null, dailyRemaining: budget.daily ? budget.daily.amount-dailySpent : null, monthlyRemaining: budget.monthly ? budget.monthly.amount-monthlySpent : null };
  }
  function create(relationshipId: string, userId: string, body: ExpenseInput, approval?: { id: string; amount: number }) {
    return db.transaction(relationshipId, async () => {
      const existing = await db.one(`${select} WHERE user_id=$1 AND request_id=$2`, userId, body.requestId) as Expense | undefined;
      if (existing) {
        if ((existing.approvalId ?? null) !== (approval?.id ?? null)) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '请求标识已用于其他消费');
        if ((await db.one('SELECT original_input FROM expenses WHERE id=$1', existing.id) as {original_input: string}).original_input !== JSON.stringify({ requestId: body.requestId, amount: body.amount, category: body.category, spentOn: body.spentOn, note: body.note })) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '该请求标识已用于另一笔内容');
        return dto(existing, (await budgets.snapshot(relationshipId, body.spentOn)).startDate);
      }
      const balance = await balances(relationshipId, body.spentOn);
      const applicable = !!balance.budget.daily && !!balance.budget.monthly;
      const countsDaily = balance.budget.daily?.categories.includes(body.category);
      const unapproved = approval ? body.amount > approval.amount : applicable && ((countsDaily && balance.dailySpent + balance.dailyCommitted + body.amount > balance.budget.daily!.amount) || balance.monthlySpent + balance.monthlyCommitted + body.amount > balance.budget.monthly!.amount);
      const id = randomUUID();
      await db.run('INSERT INTO expenses(id,relationship_id,user_id,request_id,amount,category,spent_on,note,created_at,budget_applicable,unapproved,original_input,approval_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', id, relationshipId, userId, body.requestId, body.amount, body.category, body.spentOn, body.note, now(), Number(applicable), Number(!!unapproved), JSON.stringify({ requestId: body.requestId, amount: body.amount, category: body.category, spentOn: body.spentOn, note: body.note }), approval?.id ?? null);
      if (approval) await db.run('INSERT INTO approval_credits(approval_id,expense_id,amount,spent_on) VALUES($1,$2,$3,$4)', approval.id, id, Math.min(approval.amount,body.amount), body.spentOn);
      return dto(await db.one(`${select} WHERE id=$1`, id) as Expense, balance.budget.startDate);
    });
  }
  async function list(relationshipId: string, month: string, category: string | undefined, page: number, pageSize: number) {
    const where = ' WHERE relationship_id=$1 AND substr(spent_on,1,7)=$2' + (category ? ' AND category=$3' : '');
    const args = category ? [relationshipId, month, category] : [relationshipId, month];
    const { total, totalAmount } = await db.one(`SELECT count(*) AS total, COALESCE(sum(CASE WHEN deleted_at IS NULL THEN amount-COALESCE((SELECT sum(refund_amount) FROM expense_changes WHERE expense_id=expenses.id),0) ELSE 0 END),0) ::bigint AS "totalAmount" FROM expenses${where}`, ...args) as { total: number; totalAmount: number };
    const startDate = (await budgets.snapshot(relationshipId, `${month}-01`)).startDate;
    const pagination = category ? 'LIMIT $4 OFFSET $5' : 'LIMIT $3 OFFSET $4';
    const records = (await db.all(`${select}${where} ORDER BY spent_on DESC,created_at DESC,id DESC ${pagination}`, ...args, pageSize, (page-1)*pageSize) as Expense[]).map(row => dto(row, startDate));
    return { records, totalAmount, total, page, pageSize };
  }
  async function get(relationshipId: string, id: string) {
    const row = await db.one(`${select} WHERE relationship_id=$1 AND id=$2`, relationshipId, id) as Expense | undefined;
    if (!row) throw new HttpError(404, 'NOT_FOUND', '账目不存在');
    return dto(row, (await budgets.snapshot(relationshipId, row.spentOn)).startDate);
  }
  async function detail(relationshipId: string, id: string) {
    const expense = await get(relationshipId, id);
    const changes = (await db.all('SELECT kind,reason,before_json,after_json,refund_amount AS "refundAmount",refunded_on AS "refundedOn",created_at AS "createdAt" FROM expense_changes WHERE expense_id=$1 ORDER BY id', id) as (Omit<ExpenseChange, 'before' | 'after'> & { before_json: string; after_json: string })[])
      .map(({ before_json, after_json, ...row }) => ({ ...row, before: JSON.parse(before_json), after: JSON.parse(after_json) }));
    return { expense, changes };
  }
  function change(relationshipId: string, userId: string, id: string, kind: 'update' | 'delete' | 'refund', body: ExpenseChangeInput | ExpenseEditInput | RefundInput) {
    return db.transaction(relationshipId, async () => {
      const before = await get(relationshipId, id);
      const input = JSON.stringify(Object.entries(body).sort(([a],[b]) => a.localeCompare(b)));
      const existing = await db.one('SELECT expense_id,kind,input,after_json FROM expense_changes WHERE user_id=$1 AND request_id=$2', userId, body.requestId) as { expense_id: string; kind: string; input: string; after_json: string } | undefined;
      if (existing) {
        if (existing.expense_id !== id || existing.kind !== kind || existing.input !== input) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '请求标识已用于其他操作');
        return JSON.parse(existing.after_json) as Expense;
      }
      if (before.deletedAt !== null || before.version !== body.version) throw new HttpError(409, 'VERSION_CONFLICT', '账目已变更，请刷新后重新操作');
      if (!body.reason.trim()) throw new HttpError(400, 'INVALID_REQUEST', '请填写变更原因');
      let refundAmount = 0, refundedOn: string | null = null;
      if (kind === 'update') {
        const edit = body as ExpenseEditInput;
        const firstRefund = await db.one('SELECT min(refunded_on) AS date FROM expense_changes WHERE expense_id=$1 AND refund_amount>0', id) as { date: string | null };
        if (firstRefund.date && edit.spentOn > firstRefund.date) throw new HttpError(400, 'INVALID_DATE', '消费日期不能晚于已有退款日');
        if (edit.amount < before.refunded) throw new HttpError(409, 'REFUND_CONFLICT', '金额不能小于累计退款');
        const sameDate = before.spentOn === edit.spentOn;
        const sameApprovalScope = sameDate && before.category === edit.category;
        let approvedAmount = 0;
        if (before.approvalId) {
          const credits = await db.all(`SELECT c.approval_id,c.amount,a.category FROM approval_credits c
            JOIN approvals a ON a.id=c.approval_id WHERE c.expense_id=$1 ORDER BY c.credit_id`, id) as { approval_id: string; amount: number; category: Category }[];
          let remaining = sameApprovalScope ? edit.amount : 0;
          for (const credit of credits) {
            const kept = credit.category === edit.category ? Math.min(remaining,credit.amount) : 0;
            await db.run('UPDATE approval_credits SET amount=$1 WHERE approval_id=$2', kept, credit.approval_id); remaining -= kept; approvedAmount += kept;
          }
        }
        const balance = await balances(relationshipId, edit.spentOn), budget = balance.budget;
        const oldNet = before.spentOn.slice(0,7) === edit.spentOn.slice(0,7) && before.budgetApplicable ? before.amount-before.refunded : 0;
        const oldDaily = sameDate && budget.daily?.categories.includes(before.category) ? oldNet : 0;
        const net = edit.amount-before.refunded;
        const overspend = (!!budget.daily && !!budget.monthly && ((budget.daily.categories.includes(edit.category) && balance.dailySpent+balance.dailyCommitted-oldDaily+net > budget.daily.amount) || balance.monthlySpent+balance.monthlyCommitted-oldNet+net > budget.monthly.amount));
        const unapproved = before.approvalId ? (approvedAmount > 0 ? edit.amount > approvedAmount : (sameApprovalScope && before.unapproved) || overspend) : before.unapproved || overspend;
        await db.run('UPDATE expenses SET amount=$1,category=$2,spent_on=$3,note=$4,unapproved=$5,version=version+1 WHERE id=$6', edit.amount, edit.category, edit.spentOn, edit.note, Number(unapproved), id);
      } else if (kind === 'delete') {
        if (before.refunded) throw new HttpError(409, 'REFUND_CONFLICT', '有退款的账目不能删除');
        await db.run('UPDATE expenses SET deleted_at=$1,version=version+1 WHERE id=$2', now(), id);
      } else {
        const refund = body as RefundInput;
        if (refund.refundedOn < before.spentOn) throw new HttpError(400, 'INVALID_DATE', '退款不能早于消费日期');
        if (before.refunded + refund.amount > before.amount) throw new HttpError(409, 'REFUND_CONFLICT', '累计退款不能超过原金额');
        refundAmount = refund.amount; refundedOn = refund.refundedOn;
        await db.run('UPDATE expenses SET version=version+1 WHERE id=$1', id);
      }
      const after = await get(relationshipId, id); after.refunded += refundAmount;
      await db.run('INSERT INTO expense_changes(expense_id,user_id,request_id,kind,input,reason,before_json,after_json,refund_amount,refunded_on,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', id, userId, body.requestId, kind, input, body.reason, JSON.stringify(before), JSON.stringify(after), refundAmount, refundedOn, now());
      return after;
    });
  }
  async function approveDifference(relationshipId: string, id: string, approvalId: string, amount: number, version: number) {
    const expense = await get(relationshipId,id);
    if (expense.deletedAt !== null || expense.version !== version || expense.unapprovedAmount !== amount) throw new HttpError(409,'VERSION_CONFLICT','关联账目已变更，请撤销并按最新差额重提');
    await db.run('INSERT INTO approval_credits(approval_id,expense_id,amount,spent_on) VALUES($1,$2,$3,$4)', approvalId, id, amount, expense.spentOn);
    await db.run('UPDATE expenses SET version=version+1 WHERE id=$1', id);
  }
  return { create, list, balances, summary, get, detail, change, approveDifference };
}
