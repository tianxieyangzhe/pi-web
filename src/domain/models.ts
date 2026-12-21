export type EntityId = string;
export type ISODateTime = string;
export type JsonObject = Record<string, unknown>;

export type ResourceStatus = "active" | "disabled" | "archived";
export type Project = {
  id: EntityId;
  name: string;
  description: string | null;
  kind: "code" | "knowledge" | "general";
  rootPath: string;
  status: ResourceStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type McpConfig =
  | { kind: "built_in"; implementation: "workspace" }
  | { kind: "stdio"; command: string; args: string[]; envSecretRefs: Record<string, string> }
  | { kind: "streamable_http"; url: string; authSecretRef: string | null };

export type Mcp = {
  id: EntityId;
  name: string;
  description: string | null;
  config: McpConfig;
  accessPolicy: "read_only" | "approval" | "allow";
  status: ResourceStatus;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
};

export type Agent = {
  id:string; name:string; description:string|null; scope:'builtin'|'general'|'project'|'workspace';
  source:import('./assistant').AssistantSource|null; status:'active'|'disabled';
  promptMode:'inherit'|'replace'|'empty';basePrompt:string;
  workspaceContent:import('./assistant').ContentNode[];
  projectContents:Array<{projectId:string;content:import('./assistant').ContentNode[]}>;
  isScopeDefault:boolean;createdAt:string;updatedAt:string;
};
/** Request-local configuration, never persisted into a Session. */
export type AssistantConfiguration = Pick<Agent,'name'|'description'|'scope'|'source'|'promptMode'|'basePrompt'|'workspaceContent'|'projectContents'> & {agentId:string};

export type SessionState =
  | "not_started"
  | "starting"
  | "idle"
  | "running"
  | "interrupting"
  | "ended"
  | "unavailable";

export type Session = {
  id: EntityId;
  createRequestKeyHash?: string | null;
  createRequestSha256?: string | null;
  projectId: EntityId;
  status: "open" | "closed";
  purpose: string;
  updatedAt:string;
  agentId: EntityId | null;
  mcpIds: EntityId[];
  mcpSnapshots: Mcp[];
  state: SessionState;
  nativeRef: JsonObject | null;
  nativeMetadata: JsonObject;
  createdAt: ISODateTime;
  lastActivityAt: ISODateTime | null;
  endedAt: ISODateTime | null;
};

export type ActivityEvent = {
  type: "activity";
  id: string;
  round?: number;
  kind: "thinking" | "tool" | "context";
  state: "running" | "completed" | "error";
  summary: string;
  detail?: string;
};

export type ModelSearchEvent = { type: "model_search"; api: string; provider: string; model: string; data: unknown; receivedAt: string };

export type AgentEvent =
  | ModelSearchEvent
  | { type: 'run_started'; requestId: string; startedAt: string }
  | ({ type: 'run_metrics' | 'run_progress' } & import('./session-run-metrics').SessionRunMetrics)
  | {type:"context_changed"}
  | {type:"model_changed"}
  | {type:"steering_cleared"}
  | { type: "pi_event"; piType: string; payload: unknown; temporaryId: string | null }
  | { type: "entry_link"; entryId: string; temporaryId: string }
  | { type: "message_delta"; text: string }
  | { type: "response_reset" }
  | ActivityEvent
  | { type: "session_state"; state: SessionState }
  | { type: "project_changes"; projectId: EntityId; summary: string; patch: string }
  | { type: "complete" }
  | { type: "error"; code: string; message: string; recoverable: boolean };
