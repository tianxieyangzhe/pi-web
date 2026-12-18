CREATE UNIQUE INDEX agents_general_name_unique ON agents(name) WHERE scope='general';
CREATE UNIQUE INDEX agents_builtin_name_unique ON agents(name) WHERE scope='builtin';
CREATE UNIQUE INDEX agents_project_name_unique ON agents(project_id,name) WHERE scope='project';
CREATE UNIQUE INDEX agents_workspace_name_unique ON agents(workspace_id,name) WHERE scope='workspace';
CREATE UNIQUE INDEX agents_project_default_unique ON agents(project_id) WHERE scope='project' AND is_scope_default=1;
CREATE UNIQUE INDEX agents_workspace_default_unique ON agents(workspace_id) WHERE scope='workspace' AND is_scope_default=1;
CREATE TABLE agent_project_contents (
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  workspace_id TEXT,
  content_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(content_json) AND json_type(content_json)='array'),
  PRIMARY KEY(agent_id,project_id),
  FOREIGN KEY(workspace_id,project_id) REFERENCES workspace_projects(workspace_id,id) ON DELETE RESTRICT
);
CREATE INDEX agent_project_scope_idx ON agent_project_contents(workspace_id,project_id);
CREATE TRIGGER assistant_identity_fixed BEFORE UPDATE ON agents WHEN NEW.id IS NOT OLD.id OR NEW.scope IS NOT OLD.scope OR NEW.project_id IS NOT OLD.project_id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.created_at IS NOT OLD.created_at BEGIN SELECT RAISE(ABORT,'assistant identity is immutable'); END;
CREATE TRIGGER assistant_builtin_update BEFORE UPDATE ON agents WHEN OLD.scope='builtin' BEGIN SELECT RAISE(ABORT,'builtin assistant is read only'); END;
CREATE TRIGGER assistant_builtin_delete BEFORE DELETE ON agents WHEN OLD.scope='builtin' BEGIN SELECT RAISE(ABORT,'builtin assistant is read only'); END;
CREATE TRIGGER assistant_content_insert BEFORE INSERT ON agent_project_contents WHEN NOT EXISTS(SELECT 1 FROM agents a WHERE a.id=NEW.agent_id AND ((a.scope='project' AND a.project_id=NEW.project_id AND NEW.workspace_id IS NULL) OR (a.scope='workspace' AND a.workspace_id=NEW.workspace_id))) BEGIN SELECT RAISE(ABORT,'assistant project scope mismatch'); END;
CREATE TRIGGER assistant_content_update BEFORE UPDATE ON agent_project_contents WHEN NEW.agent_id IS NOT OLD.agent_id OR NEW.project_id IS NOT OLD.project_id OR NEW.workspace_id IS NOT OLD.workspace_id BEGIN SELECT RAISE(ABORT,'assistant content identity is immutable'); END;
INSERT INTO agents(id,name,scope,prompt_mode,status,created_at,updated_at) VALUES('agent_default','默认','builtin','inherit','active',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')),('agent_plain','素白','builtin','empty','active',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
