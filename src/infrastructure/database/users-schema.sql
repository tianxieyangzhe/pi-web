CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('enabled','disabled')),
  project_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(project_ids) AND json_type(project_ids)='array'),
  workspace_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(workspace_ids) AND json_type(workspace_ids)='array'),
  allowed_tools TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allowed_tools) AND json_type(allowed_tools)='array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  password_hash TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(typeof(revision)='integer' AND revision>=1 AND revision<=9007199254740991),
  online_status TEXT NOT NULL DEFAULT 'offline' CHECK(online_status IN ('online','offline')),
  login_ip TEXT,
  CHECK(online_status='online' OR login_ip IS NULL),
  CHECK(
    (id='admin' AND name='admin' AND status='enabled' AND project_ids='[]' AND workspace_ids='[]'
      AND allowed_tools='[]' AND password_hash IS NULL AND revision=1 AND login_ip IS NULL)
    OR (id<>'admin' AND name<>'admin' AND password_hash IS NOT NULL AND length(password_hash)>0)
  )
);
CREATE UNIQUE INDEX users_one_online_guest ON users(online_status) WHERE name<>'admin' AND online_status='online';
CREATE TRIGGER users_admin_insert BEFORE INSERT ON users
WHEN (NEW.id='admin' OR NEW.name='admin') AND EXISTS(SELECT 1 FROM users WHERE id='admin' OR name='admin')
BEGIN SELECT RAISE(ABORT,'admin is immutable'); END;
CREATE TRIGGER users_admin_delete BEFORE DELETE ON users WHEN OLD.name='admin'
BEGIN SELECT RAISE(ABORT,'admin is immutable'); END;
CREATE TRIGGER users_identity_fixed BEFORE UPDATE ON users
WHEN NEW.id IS NOT OLD.id OR NEW.name IS NOT OLD.name OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'user identity is immutable'); END;
CREATE TRIGGER users_admin_fixed BEFORE UPDATE ON users WHEN OLD.name='admin' AND (
  NEW.status IS NOT OLD.status OR NEW.project_ids IS NOT OLD.project_ids OR NEW.workspace_ids IS NOT OLD.workspace_ids
  OR NEW.allowed_tools IS NOT OLD.allowed_tools OR NEW.updated_at IS NOT OLD.updated_at
  OR NEW.password_hash IS NOT OLD.password_hash OR NEW.revision IS NOT OLD.revision OR NEW.login_ip IS NOT OLD.login_ip
)
BEGIN SELECT RAISE(ABORT,'admin is immutable'); END;
