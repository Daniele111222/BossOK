import { Agent } from 'node:https';
import { defineConfig } from 'vite';
import uni from '@dcloudio/vite-plugin-uni';

const apiProxyTarget = process.env.BOSSOK_API_PROXY_TARGET;
const apiProxyIpv4 = process.env.BOSSOK_API_PROXY_IPV4;
const agent = apiProxyTarget?.startsWith('https://') && apiProxyIpv4 ? new Agent({
  autoSelectFamily: false,
  lookup: (_hostname, _options, callback) => callback(null, apiProxyIpv4, 4)
}) : undefined;

export default defineConfig({
  plugins: [uni()],
  server: {
    proxy: { '/api': { target: apiProxyTarget || 'http://127.0.0.1:3000', changeOrigin: Boolean(apiProxyTarget), agent } }
  }
});
