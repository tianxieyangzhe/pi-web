CREATE TABLE guest_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT CHECK(user_id <> 'admin'),
  scope TEXT NOT NULL CHECK(scope IN ('project','workspace')),
  project_id TEXT REFERENCES projects(id) ON DELETE RESTRICT,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE RESTRICT,
  default_project_id TEXT,
  assistant_id TEXT NOT NULL DEFAULT 'agent_default' REFERENCES agents(id) ON DELETE RESTRICT,
  purpose TEXT NOT NULL DEFAULT '' CHECK(length(purpose)<=500),
  native_ref_json TEXT CHECK(native_ref_json IS NULL OR (json_valid(native_ref_json) AND json_type(native_ref_json)='object' AND json_extract(native_ref_json,'$.kind') IS 'pi' AND json_type(native_ref_json,'$.sessionFile') IS 'text' AND json_type(native_ref_json,'$.sessionId') IS 'text' AND json_type(native_ref_json,'$.cwd') IS 'text' AND length(json_extract(native_ref_json,'$.sessionFile'))>0 AND length(json_extract(native_ref_json,'$.sessionId'))>0 AND length(json_extract(native_ref_json,'$.cwd'))>0)),
  create_request_key TEXT,
  create_request_key_hash TEXT,
  create_request_sha256 TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK((scope='project' AND project_id IS NOT NULL AND workspace_id IS NULL AND default_project_id IS NULL AND create_request_key IS NULL) OR (scope='workspace' AND project_id IS NULL AND workspace_id IS NOT NULL AND default_project_id IS NOT NULL AND create_request_key IS NOT NULL AND create_request_key_hash IS NULL)),
  CHECK(create_request_sha256 IS NULL OR (length(create_request_sha256)=64 AND create_request_sha256 NOT GLOB '*[^0-9a-f]*')),
  CHECK((scope='project' AND ((create_request_key_hash IS NULL AND create_request_sha256 IS NULL) OR (create_request_key_hash IS NOT NULL AND create_request_sha256 IS NOT NULL AND length(create_request_key_hash)=64 AND create_request_key_hash NOT GLOB '*[^0-9a-f]*'))) OR (scope='workspace' AND create_request_sha256 IS NOT NULL)),
  FOREIGN KEY(workspace_id,default_project_id) REFERENCES workspace_projects(workspace_id,id) ON DELETE RESTRICT,
  UNIQUE(user_id,project_id,create_request_key_hash),
  UNIQUE(user_id,workspace_id,create_request_key)
);
CREATE INDEX guest_sessions_project_idx ON guest_sessions(user_id,scope,project_id,created_at,id);
CREATE INDEX guest_sessions_workspace_idx ON guest_sessions(user_id,scope,workspace_id,created_at,id);
CREATE UNIQUE INDEX guest_sessions_native_id_unique ON guest_sessions(json_extract(native_ref_json,'$.sessionId')) WHERE native_ref_json IS NOT NULL;
CREATE UNIQUE INDEX guest_sessions_native_file_unique ON guest_sessions(json_extract(native_ref_json,'$.sessionFile')) WHERE native_ref_json IS NOT NULL;
CREATE TRIGGER guest_sessions_identity_fixed BEFORE UPDATE ON guest_sessions WHEN NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.scope IS NOT OLD.scope OR NEW.project_id IS NOT OLD.project_id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.default_project_id IS NOT OLD.default_project_id OR NEW.created_at IS NOT OLD.created_at OR NEW.create_request_key IS NOT OLD.create_request_key OR NEW.create_request_key_hash IS NOT OLD.create_request_key_hash OR NEW.create_request_sha256 IS NOT OLD.create_request_sha256 OR (OLD.native_ref_json IS NOT NULL AND NEW.native_ref_json IS NOT OLD.native_ref_json) OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS NOT OLD.ended_at) BEGIN SELECT RAISE(ABORT,'guest session identity is immutable'); END;
CREATE TRIGGER guest_sessions_project_root_fixed BEFORE UPDATE OF root_path ON projects WHEN NEW.root_path IS NOT OLD.root_path AND EXISTS(SELECT 1 FROM guest_sessions WHERE project_id=OLD.id) BEGIN SELECT RAISE(ABORT,'project has guest sessions'); END;
CREATE TRIGGER guest_sessions_workspace_root_fixed BEFORE UPDATE OF root_path ON workspace_projects WHEN NEW.root_path IS NOT OLD.root_path AND EXISTS(SELECT 1 FROM guest_sessions WHERE default_project_id=OLD.id) BEGIN SELECT RAISE(ABORT,'workspace project has guest sessions'); END;
CREATE TRIGGER guest_sessions_cwd_insert BEFORE INSERT ON guest_sessions WHEN NEW.native_ref_json IS NOT NULL AND json_extract(NEW.native_ref_json,'$.cwd') IS NOT CASE NEW.scope WHEN 'project' THEN (SELECT root_path FROM projects WHERE id=NEW.project_id) ELSE (SELECT root_path FROM workspace_projects WHERE workspace_id=NEW.workspace_id AND id=NEW.default_project_id) END BEGIN SELECT RAISE(ABORT,'guest native cwd differs from resource'); END;
CREATE TRIGGER guest_sessions_cross_guest_sessions_insert BEFORE INSERT ON guest_sessions WHEN EXISTS(SELECT 1 FROM sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) OR EXISTS(SELECT 1 FROM workspace_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;
CREATE TRIGGER guest_sessions_cross_sessions_insert BEFORE INSERT ON sessions WHEN EXISTS(SELECT 1 FROM guest_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;
CREATE TRIGGER guest_sessions_cross_workspace_sessions_insert BEFORE INSERT ON workspace_sessions WHEN EXISTS(SELECT 1 FROM guest_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;
CREATE TRIGGER guest_sessions_cwd_update BEFORE UPDATE ON guest_sessions WHEN NEW.native_ref_json IS NOT NULL AND json_extract(NEW.native_ref_json,'$.cwd') IS NOT CASE NEW.scope WHEN 'project' THEN (SELECT root_path FROM projects WHERE id=NEW.project_id) ELSE (SELECT root_path FROM workspace_projects WHERE workspace_id=NEW.workspace_id AND id=NEW.default_project_id) END BEGIN SELECT RAISE(ABORT,'guest native cwd differs from resource'); END;
CREATE TRIGGER guest_sessions_cross_guest_sessions_update BEFORE UPDATE ON guest_sessions WHEN EXISTS(SELECT 1 FROM sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) OR EXISTS(SELECT 1 FROM workspace_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;
CREATE TRIGGER guest_sessions_cross_sessions_update BEFORE UPDATE ON sessions WHEN EXISTS(SELECT 1 FROM guest_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;
CREATE TRIGGER guest_sessions_cross_workspace_sessions_update BEFORE UPDATE ON workspace_sessions WHEN EXISTS(SELECT 1 FROM guest_sessions WHERE id=NEW.id OR (NEW.native_ref_json IS NOT NULL AND (json_extract(native_ref_json,'$.sessionId')=json_extract(NEW.native_ref_json,'$.sessionId') OR json_extract(native_ref_json,'$.sessionFile')=json_extract(NEW.native_ref_json,'$.sessionFile')))) BEGIN SELECT RAISE(ABORT,'guest session identity collides with another scope'); END;

CREATE INDEX guest_sessions_assistant_idx ON guest_sessions(assistant_id);
CREATE TRIGGER guest_sessions_assistant_insert BEFORE INSERT ON guest_sessions
WHEN NOT EXISTS (SELECT 1 FROM agents WHERE id=NEW.assistant_id AND (scope IN ('builtin','general') OR (scope=NEW.scope AND coalesce(project_id,workspace_id)=coalesce(NEW.project_id,NEW.workspace_id))))
BEGIN SELECT RAISE(ABORT,'invalid assistant selection'); END;
CREATE TRIGGER guest_sessions_assistant_update BEFORE UPDATE OF assistant_id ON guest_sessions
WHEN NOT EXISTS (SELECT 1 FROM agents WHERE id=NEW.assistant_id AND (scope IN ('builtin','general') OR (scope=NEW.scope AND coalesce(project_id,workspace_id)=coalesce(NEW.project_id,NEW.workspace_id))))
BEGIN SELECT RAISE(ABORT,'invalid assistant selection'); END;
