DROP INDEX users_role;

CREATE TABLE budget_save_requests (
  relationship_id TEXT NOT NULL REFERENCES relationships(id),
  request_id TEXT NOT NULL,
  input TEXT NOT NULL,
  PRIMARY KEY (relationship_id, request_id)
);

CREATE INDEX push_device_user ON push_devices(user_id);
