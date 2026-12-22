import type { ActivityEvent, AgentEvent, AssistantConfiguration, JsonObject, Session } from "@/domain/models";

export type PiSessionHandle = object;

export type SessionRuntimeInput = {
  projectName?:string;
  assistantContext?:{key:string;prompt:string};
  /** Per-request input; assistant content is never part of the business Session model. */
  session: Session & {assistantConfiguration?:AssistantConfiguration|null};
  selectedModel?: { provider: string; modelId: string };
  workingDirectory: string;
  allowProjectWrite: boolean;
  allowProjectRead?:boolean;
  projectSession?: boolean;
  nativeCodingTools?: boolean;
  callerContext?: string;
  workspace?: { id: string; defaultProjectId: string; projects: import("@/domain/workspace").WorkspaceProject[]; prompt: string };
};

export interface PiRuntimePort {
  setAssistant?(handle:object,assistant:AssistantConfiguration|null|undefined,context?:SessionRuntimeInput["assistantContext"]):void;
  getHandle(sessionId: string, input?: SessionRuntimeInput): PiSessionHandle | undefined;
  isBusy?(handle: PiSessionHandle): boolean;
  refreshModel?(handle: PiSessionHandle): Promise<void>;
  subscribe?(handle: PiSessionHandle, listener: (event: AgentEvent) => void): () => void;
  open(input: SessionRuntimeInput): Promise<{ handle: PiSessionHandle; nativeRef: JsonObject }>;
  restore(input: SessionRuntimeInput): Promise<PiSessionHandle>;
  initializeProject?(input: SessionRuntimeInput, commit: (ref: JsonObject) => JsonObject): Promise<PiSessionHandle>;
  readTree?(input: SessionRuntimeInput): Promise<{ entries: Array<{ entry: unknown; label: string | null; labelTimestamp: string | null }>; activeLeafId: string | null }>;
  validateToolSearch?(): void;
  validateWebSearch?(handle: PiSessionHandle): void;
  send(handle: PiSessionHandle, message: string, emit: (event: AgentEvent) => void, onAssistantStream?: () => void, references?: import("@/domain/message-references").ReferenceContent, allowProjectWrite?: boolean, webSearch?: boolean, toolSearch?: boolean, tools?: import('@/application/tool-catalog-service').ToolRun): Promise<void>;
  steer?(handle: PiSessionHandle, content: string): Promise<void>;
  isCompacting?(handle: PiSessionHandle): boolean;
  validateImageReferences?(handle: PiSessionHandle, refs: readonly string[]): Promise<void>;
  imageActivity?(handle: PiSessionHandle): import("@/domain/conversation-images").ImageActivity | null;
  steeringQueue?(handle: PiSessionHandle): readonly string[];
  interrupt(handle: PiSessionHandle): Promise<void>;
  stopForDeletion?(handle: PiSessionHandle): Promise<void>;
  readMessages(input: SessionRuntimeInput): Promise<Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    createdAt: string;
    entries?: Array<{ id: string; kind: "text" | "tool"; text?: string; activity?: ActivityEvent }>;
  }>>;
  close(handle: PiSessionHandle): Promise<void>;
}
