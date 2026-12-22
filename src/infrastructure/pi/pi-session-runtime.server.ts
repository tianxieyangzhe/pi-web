import { createToolSearchScope, toolSearchNames } from "./tool-search-scope";
import { toolSearchConfiguration, type ToolSearchDependencies } from "./tool-search-client";
import { createServerWebSearchScope, assertServerWebSearch } from "./server-web-search";
import { createPersistentAgentSession } from "./create-session.server";
import { subscribeNativeSession } from "./native-session-events.server";
import {requestScopeInstructions} from "@/domain/execution-operation";
import { appendMessageReferences, validateSessionImage } from "./message-references.server";
import { sessionContextFiles } from "@/infrastructure/references/session-context-files.server";
type ContextSnapshot = { documents:Array<{path:string;content:string}> };
import { createMessageReferenceScope } from "./message-reference-scope.server";
import {sameRuntimeConfiguration} from "@/domain/runtime-configuration";
import {projectAssistantMessages,effectiveAssistantPrompt,createAssistantPromptReader} from "./assistant-prompt.server";
import type {PiContextPort} from "@/application/ports/pi-context";
import type {
  AgentEvent,
  Agent,
  JsonObject,
  Session,
} from "@/domain/models";
import { closeSync, existsSync, mkdirSync, openSync, rmSync, rmdirSync, statSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { readNativeFile, readTreeFile, rereadNativeFile } from "./session-tree.server";
import { isDeepStrictEqual } from 'node:util';
import { safeToolTarget } from "./tool-target";
import {
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  getAgentDir,
  SessionManager,
  findCutPoint,
} from "@earendil-works/pi-coding-agent";
import type { AgentSession as PiAgentSession, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { PiRuntimePort, SessionRuntimeInput } from "@/application/ports/pi-runtime";
import { loadModelConfiguration, resolveConfiguredModel, resolveSessionModel } from "./model-config.server";
import { createSessionNetwork } from './session-network.server';
import { branchEntries, branchImageReferences, fileDigest, persistManager, prepareFork, renderSessionExport } from "./session-artifacts.server";

import {canonical,hash} from "@/domain/project-operations";
import { DomainError } from "@/domain/errors";
import {sessionPreview,type SessionPreview} from "@/domain/session-preview";
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { sessionThinkingLevels, type SessionThinkingLevel, type SessionModelSelection } from '@/domain/session-tools';
import { emptyInspection, type NativeContextContent, type NativeContextInspection } from "@/domain/native-context";
import {projectTranscriptEntries} from "./transcript-projection";
import { isImageTool, type ActiveImage } from '@/domain/conversation-images';
import { imageModelFor, registerConversationImageTools, type ImageDispatchState } from './conversation-image-tools.server';
import { registerDocumentTools } from './document-tools.server';
import { registerGuestBash } from './guest-bash.server';
import { registerNativeFileTools } from './native-file-tools.server';
import type { ToolRun } from '@/application/tool-catalog-service';
import type { CheckPath } from '@/application/ports/path-decision';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { copySessionOriginals, sessionFilesRoot, sessionFileDirectory, sessionAttachmentReadPolicy } from '@/infrastructure/references/session-files.server';
import { defaultTools, documentTools } from '@/domain/tool-options';

type Handle = {
  network: ReturnType<typeof createSessionNetwork>;
  deleting?: boolean;
  acceptingSteer?: boolean;
  imageLocked?: boolean;
  activeImages: Map<string, ActiveImage>;
  imageDispatch?: ImageDispatchState;
  discardedSteering?: number;
  steeringWrites?: Set<Promise<unknown>>;
  session: PiAgentSession;
  referenceScope: ReturnType<typeof createMessageReferenceScope>;
  searchScope: ReturnType<typeof createServerWebSearchScope>;
  toolSearchScope: ReturnType<typeof createToolSearchScope>;
  configureTools: (tools?: { checkPath?: CheckPath; checkWritePath?: CheckPath; guestBash?: boolean }) => void;
  manager: SessionManager;
  cwd: string;
  isProjectSession: boolean;
  input: SessionRuntimeInput;
  refreshContext:()=>ContextSnapshot;
  readDefaultPrompt:()=>string;
  promptDirty?:boolean;
  contextFingerprint?:string;
  useConfiguration:(configuration:Awaited<ReturnType<typeof loadModelConfiguration>>)=>void;
};

type PiEvent = {
  type?: string;
  id?: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  assistantMessageEvent?: {
    type?: string;
    contentIndex?: number;
    delta?: string;
    content?: unknown;
    toolCall?: { id?: string; name?: string; arguments?: unknown };
  };
  delta?: string;
  result?: unknown;
  args?: unknown;
  partialResult?: unknown;
};

const PUBLIC_SUMMARY_OPEN = "[[PI_PUBLIC_SUMMARY]]";
const PUBLIC_SUMMARY_CLOSE = "[[/PI_PUBLIC_SUMMARY]]";

type TurnState = {
  publicText: string;
  toolDetails: Map<string, string | undefined>;
};

function textContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const item = part as { type?: string; text?: string; thinking?: string };
      return item.type === "text" ? item.text ?? "" : "";
    })
    .join("");
}

function nativeRef(session: PiAgentSession, manager: SessionManager, cwd: string): JsonObject {
  const sessionFile = session.sessionFile ?? manager.getSessionFile();
  if (!sessionFile) throw new Error("Pi 没有返回可恢复的原生 Session 文件");
  return {
    kind: "pi",
    sessionFile,
    sessionId: session.sessionId,
    cwd,
  };
}

export function visibleToolLabel(toolName: string): string {
  const labels: Record<string, string> = {
    bash: "执行命令",
    edit: "编辑文件",
    find: "查找文件",
    grep: "搜索内容",
    ls: "浏览目录",
    read: "读取文件",
    write: "写入文件",
  };
  const safeName = toolName.replace(/[^\p{L}\p{N}_.:-]/gu, "").slice(0, 80);
  const label = Object.prototype.hasOwnProperty.call(labels, toolName) ? labels[toolName] : "";
  if (label && safeName) return `${label}（${safeName}）`;
  return safeName || "执行已授权工具";
}

export function safePublicSummary(value: string, workingDirectory: string): string {
  return value
    .replaceAll(workingDirectory, "项目根目录")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/-]+=*)\b/gi, "[已隐藏敏感信息]")
    .replace(/\b((?:OPENAI|API|ACCESS|SECRET|TOKEN|PASSWORD)[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)?\s*[:=]\s*)[^\s,;]+/gi, "$1[已隐藏]")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .trim()
    .slice(0, 600);
}

export function extractPublicSummary(value: string): { summary?: string; text: string } {
  const openIndex = value.indexOf(PUBLIC_SUMMARY_OPEN);
  if (openIndex < 0) return { text: value };
  const closeIndex = value.indexOf(PUBLIC_SUMMARY_CLOSE, openIndex + PUBLIC_SUMMARY_OPEN.length);
  if (closeIndex < 0) return { text: value.slice(0, openIndex) };
  return {
    summary: value.slice(openIndex + PUBLIC_SUMMARY_OPEN.length, closeIndex),
    text: value.slice(0, openIndex) + value.slice(closeIndex + PUBLIC_SUMMARY_CLOSE.length),
  };
}

function promptBehavior(input:SessionRuntimeInput){return [requestScopeInstructions,input.callerContext??''].filter(Boolean).join('\n\n');}
function loaderFor(input:SessionRuntimeInput,referenceScope:ReturnType<typeof createMessageReferenceScope>,searchScope:ReturnType<typeof createServerWebSearchScope>,toolSearchScope:ReturnType<typeof createToolSearchScope>,configureTools:(pi:ExtensionAPI)=>void):DefaultResourceLoader{
 const loader=new DefaultResourceLoader({noExtensions:true,extensionFactories:[referenceScope.extension,searchScope.extension,toolSearchScope.extension,configureTools],noSkills:true,noContextFiles:true,noPromptTemplates:true,cwd:input.workingDirectory,agentDir:getAgentDir(),additionalSkillPaths:[],systemPromptOverride:()=>undefined,appendSystemPrompt:[]});
 loader.getSystemPrompt=()=>undefined;loader.getAppendSystemPrompt=()=>[];return loader;
}

function mapEvent(
  event: PiEvent,
  emit: (event: AgentEvent) => void,
  turn: TurnState,
  workingDirectory: string,
): void {
  const modelEvent = event.assistantMessageEvent;
  const emitResponseText = (text: string) => {
    if (!text) return;
    turn.publicText += text;
    emit({ type: "message_delta", text });
  };
  if (event.type === "turn_start") {
    turn.publicText = "";
    turn.toolDetails.clear();
    return;
  }
  if (event.type === "message_update" && (modelEvent?.type === "thinking_start" || modelEvent?.type === "thinking_delta" || modelEvent?.type === "thinking_end")) {
    return;
  }
  if (event.type === "message_update" && modelEvent?.type === "text_delta") {
    emitResponseText(modelEvent.delta ?? "");
    return;
  }
  if (event.type === "message_update" && modelEvent?.type === "toolcall_end") {
    const toolCall = modelEvent.toolCall;
    if (toolCall?.id) turn.toolDetails.set(toolCall.id, safeToolTarget(toolCall.name ?? "", toolCall.arguments, workingDirectory));
    return;
  }
  if (event.type === "tool_execution_start") {
    emit({
      type: "activity",
      id: `tool-${event.toolCallId ?? event.toolName ?? "unknown"}`,
      kind: "tool",
      state: "running",
      summary: event.toolName || "tool",
      ...(turn.toolDetails.get(event.toolCallId ?? "") ? { detail: turn.toolDetails.get(event.toolCallId ?? "") } : {}),
    });
    return;
  }
  if (event.type === "tool_execution_update") {
    emit({
      type: "activity",
      id: `tool-${event.toolCallId ?? event.toolName ?? "unknown"}`,
      kind: "tool",
      state: "running",
      summary: event.toolName || "tool",
      ...(turn.toolDetails.get(event.toolCallId ?? "") ? { detail: turn.toolDetails.get(event.toolCallId ?? "") } : {}),
    });
    return;
  }
  if (event.type === "tool_execution_end") {
    emit({
      type: "activity",
      id: `tool-${event.toolCallId ?? event.toolName ?? "unknown"}`,
      kind: "tool",
      state: event.isError ? "error" : "completed",
      summary: `${event.isError ? "失败：" : ""}${event.toolName || "tool"}`,
      ...(turn.toolDetails.get(event.toolCallId ?? "") ? { detail: turn.toolDetails.get(event.toolCallId ?? "") } : {}),
    });
    return;
  }
  
}

export function createPiEventMapper(showActionSummary: boolean, workingDirectory: string, emit: (event: AgentEvent) => void) {
  const turn: TurnState = {
    publicText: "",
    toolDetails: new Map(),
  };
  return (event: unknown) => mapEvent(event as PiEvent, emit, turn, workingDirectory);
}

export class PiSessionRuntime implements PiRuntimePort, PiContextPort {
  constructor(private readonly modelSource: () => Promise<Awaited<ReturnType<typeof loadModelConfiguration>> & { model?: import("@earendil-works/pi-ai").Model<import("@earendil-works/pi-ai").Api> }> = loadModelConfiguration, private readonly toolSearchDependencies: ToolSearchDependencies = {}, private readonly contextFilesSource:(id:string)=>ContextSnapshot = ()=>({documents:[]}), private readonly attachmentRoot = sessionFilesRoot) {}
  private readonly handles = new Map<string, Handle>();
  private readonly restoredTrees = new WeakMap<Handle, ReturnType<typeof readNativeFile>>();
  private readonly previews = new Map<string, { fingerprint: string; value: SessionPreview }>();

  setAssistant(handle:object,assistant:SessionRuntimeInput["session"]["assistantConfiguration"],context?:SessionRuntimeInput['assistantContext']){const h=handle as Handle;if(JSON.stringify(h.input.session.assistantConfiguration)!==JSON.stringify(assistant)||h.input.assistantContext?.key!==context?.key){h.input.session.assistantConfiguration=assistant;h.input.assistantContext=context;h.promptDirty=true;}}

  private configuredModel() { return this.modelSource(); }

  private async create(input: SessionRuntimeInput, manager: SessionManager): Promise<Handle> {
    const readPrompt=await createAssistantPromptReader();
    const referenceScope = createMessageReferenceScope();
    const searchScope = createServerWebSearchScope();
    const toolSearchScope = createToolSearchScope(this.toolSearchDependencies);
    let extension: ExtensionAPI;
    const nativeBash = () => {
      const cwd = input.workingDirectory;
      if (input.callerContext || !input.allowProjectWrite) return createBashToolDefinition(cwd);
      const tool = createBashToolDefinition(cwd, {
        spawnHook: state => ({ ...state, env: { ...state.env, PI_SESSION_IMAGE_DIR: sessionFileDirectory(manager.getSessionId(), this.attachmentRoot) } }),
      });
      return { ...tool, description: `${tool.description} 用户明确要求将会话原图保存到当前项目时，可从环境变量 PI_SESSION_IMAGE_DIR 指定的目录加上原图引用读取原件，然后复制到用户指定的项目路径。除非用户明确要求覆盖，否则保留已有目标文件。` };
    };
    let activeCheck: CheckPath | undefined, activeWrite: CheckPath | undefined, activeBash = false;
    const configureTools = (tools?: { checkPath?: CheckPath; checkWritePath?: CheckPath; guestBash?: boolean }) => {
      if (activeCheck === tools?.checkPath && activeWrite === tools?.checkWritePath && activeBash === Boolean(tools?.guestBash)) return;
      const restoreNativeBash = activeBash && !tools?.guestBash;
      activeCheck = tools?.checkPath; activeWrite = tools?.checkWritePath; activeBash = Boolean(tools?.guestBash);
      registerNativeFileTools(extension, input.workingDirectory, tools?.checkPath, tools?.checkWritePath);
      registerDocumentTools(extension, input.workingDirectory, sessionFilesRoot, tools?.checkPath, tools?.checkWritePath, tools?.checkWritePath ? sessionFileDirectory(manager.getSessionId()) : undefined);
      if (tools?.guestBash && tools.checkPath) registerGuestBash(extension, input.workingDirectory, tools.checkPath);
      else if (restoreNativeBash) extension.registerTool(nativeBash());
    };
    let currentConfiguration = await this.configuredModel();
    const network = createSessionNetwork(currentConfiguration.sessionNetwork);
    let handle: Handle;
    const registerImages = (pi: ExtensionAPI) => registerConversationImageTools(pi, () => currentConfiguration, manager.getSessionId(), this.attachmentRoot, network.fetch, () => handle.imageDispatch, (callId, details) => {
      if (details) handle.activeImages.set(callId, details);
      else handle.activeImages.delete(callId);
      if (!details || handle.imageLocked) return;
      handle.imageLocked = true;
      handle.discardedSteering = (handle.discardedSteering ?? 0) + handle.session.clearQueue().steering.length;
    });
    const loader = loaderFor(input, referenceScope, searchScope, toolSearchScope, pi => {
      extension = pi;
      pi.on('before_provider_request', (event, ctx) => {
        if (ctx.thinkingLevel !== 'off' || !event.payload || typeof event.payload !== 'object') return;
        const key = ctx.model?.api === 'openai-responses' ? 'reasoning'
          : ctx.model?.api === 'openai-completions' ? 'reasoning_effort' : null;
        if (!key || !Object.hasOwn(event.payload, key)) return;
        const payload = { ...event.payload } as Record<string, unknown>;
        delete payload[key];
        return payload;
      });
      pi.on('context_with_system',event=>({messages:projectAssistantMessages(event.messages,input.session.assistantConfiguration,input.assistantContext?.prompt??input.workspace?.prompt??'',promptBehavior(input))}));
      registerDocumentTools(pi, input.workingDirectory, sessionFilesRoot);
      if (!input.callerContext) {
        registerImages(pi);
        if (input.nativeCodingTools && input.allowProjectWrite) pi.registerTool(nativeBash());
      }
    });
    let context = this.contextFilesSource(input.session.id);
    loader.getAgentsFiles = () => ({agentsFiles:context.documents});
    await loader.reload();
    const configuration = currentConfiguration;
    const branch = manager.getBranch();
    const selected = input.selectedModel ?? branch.findLast(entry => entry.type === "model_change");
    const thinking = branch.findLast(entry => entry.type === "thinking_level_change");
    const thinkingLevel = sessionThinkingLevels.find(level => level === thinking?.thinkingLevel);
    if (thinking && thinkingLevel === undefined) throw new DomainError('SESSION_TREE_READ_FAILED', '原生会话的思考等级无法恢复', 500, true);
    const model = input.selectedModel ? await resolveConfiguredModel(configuration,input.selectedModel) : await resolveSessionModel(configuration,selected&&'provider' in selected?{provider:selected.provider,modelId:selected.modelId}:configuration.model?{provider:configuration.model.provider,modelId:configuration.model.id}:undefined);
    const modelRuntime = new Proxy(configuration.runtime, {
      get(_target, property) {
        const runtime = currentConfiguration.runtime;
        if (property === 'streamSimple') return network.stream.bind(network, runtime);
        const value = Reflect.get(runtime, property, runtime);
        return typeof value === 'function' ? value.bind(runtime) : value;
      },
    });
    const result = await createPersistentAgentSession({
      cwd: input.workingDirectory,
      sessionManager: manager,
      modelRuntime,
      resourceLoader: loader,
      settingsManager: network.settingsManager,
      thinkingLevel,
      model,
      tools: [...defaultTools, ...toolSearchNames, ...documentTools],

    });
    result.session.setActiveToolsByName(result.session.getActiveToolNames().filter(name => defaultTools.includes(name)));
    const effective=manager.getBranch().findLast(entry=>entry.type==='model_change');
    if(effective?.provider!==model.provider||effective?.modelId!==model.id)await result.session.setModel(model);
    handle = {
      session: result.session,
      activeImages: new Map(),
      network,
      referenceScope,
      searchScope,
      toolSearchScope,
      configureTools,
      manager,
      cwd: input.workingDirectory,
      isProjectSession: input.projectSession !== false,
      input,
      contextFingerprint:JSON.stringify(context),
      refreshContext:()=>{context=this.contextFilesSource(input.session.id);return context;},
      readDefaultPrompt:()=>readPrompt(result.session.extensionRunner.createCommandContext().getSystemPromptOptions(),input.session.assistantConfiguration,input.assistantContext?.prompt??input.workspace?.prompt??'',promptBehavior(input)),
      useConfiguration:configuration=>{
        const refresh = !isDeepStrictEqual(imageModelFor(currentConfiguration), imageModelFor(configuration));
        currentConfiguration = configuration;
        if (refresh && !input.callerContext) registerImages(extension);
      },
    };
    return handle;
  }

  private async refreshHandle(handle:Handle,selected?:{provider:string;modelId:string}){
    const configuration=await this.configuredModel();
    const branchModel=handle.manager.getBranch().findLast(entry=>entry.type==='model_change');
    const model=selected?await resolveConfiguredModel(configuration,selected):await resolveSessionModel(configuration,branchModel?{provider:branchModel.provider,modelId:branchModel.modelId}:undefined);
    handle.useConfiguration(configuration);
    const previous=handle.session.model;
    if(previous?.provider===model.provider&&previous.id===model.id){if(JSON.stringify(previous)!==JSON.stringify(model))handle.session.agent.state.model=model;}
    else{await handle.session.setModel(model);persistManager(handle.manager);}
  }

  async validateImageReferences(handle: object, refs: readonly string[]) {
    const value = handle as Handle;
    if (value.input.callerContext) throw new DomainError('REFERENCE_OUTSIDE_SCOPE', '当前会话不允许引用原图', 403, true);
    for (const ref of refs) await validateSessionImage(value.session.sessionId, this.attachmentRoot, ref);
  }

  imageActivity(handle: object) {
    const value = handle as Handle;
    return value.imageLocked ? { active: [...value.activeImages.values()] } : null;
  }

  async refreshModel(handle:object) {await this.refreshHandle(handle as Handle);}

  async open(input: SessionRuntimeInput) {
    const manager = SessionManager.create(input.workingDirectory);
    const handle = await this.create(input, manager);
    this.handles.set(input.session.id, handle);
    return { handle, nativeRef: nativeRef(handle.session, manager, input.workingDirectory) };
  }

  async initializeProject(input: SessionRuntimeInput, commit: (ref: JsonObject) => JsonObject) {
    const directory = join(process.cwd(), ".data", input.workspace ? "workspace-pi-sessions" : "project-pi-sessions");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, createHash("sha256").update(input.session.id).digest("hex") + ".jsonl");
    const lock = file + ".lock";
    try { mkdirSync(lock, { mode: 0o700 }); } catch { throw new DomainError("SESSION_INITIALIZATION_LOCKED", "Session 初始化中或有残留锁，需人工核对", 409, true); }
    try {
      if (!existsSync(file)) { closeSync(openSync(file, "wx", 0o600)); SessionManager.open(file, directory, input.workingDirectory); }
      const verified = readNativeFile(file, input.workingDirectory);
      if (!verified.endsWithNewline) throw new DomainError("SESSION_TREE_READ_FAILED", "原生历史末尾不完整", 500, true);
      const winner = commit({ kind: "pi", sessionFile: file, sessionId: verified.header.id, cwd: input.workingDirectory });
      return await this.restore({ ...input, session: { ...input.session, nativeRef: winner } });
    } finally { rmdirSync(lock); }
  }

  async restore(input: SessionRuntimeInput) {
    const reference = input.session.nativeRef;
    const sessionFile = reference?.sessionFile;
    if (typeof sessionFile !== "string" || !sessionFile || typeof reference?.sessionId !== "string") throw new DomainError("NO_NATIVE_REF", "Pi 原生 Session 引用无效", 409, true);
    const verified = readNativeFile(sessionFile, input.workingDirectory, reference.sessionId);
    if (!verified.endsWithNewline) throw new DomainError("SESSION_TREE_READ_FAILED", "原生历史末尾不完整", 500, true);
    const manager = SessionManager.open(sessionFile, undefined, input.workingDirectory);
    if(manager.getSessionId()!==reference?.sessionId||manager.getHeader()?.cwd!==input.workingDirectory)throw new DomainError("NO_NATIVE_REF","Pi 原生历史归属不一致",409,true);
    const handle = await this.create(input, manager);
    const unchanged = isDeepStrictEqual([manager.getHeader(), ...manager.getEntries()], verified.entries);
    if (unchanged && rereadNativeFile(sessionFile, input.workingDirectory, reference.sessionId, verified) === verified) {
      this.restoredTrees.set(handle, verified);
      setTimeout(() => this.restoredTrees.delete(handle), 2000).unref();
    } else {
      persistManager(manager);
    }
    this.handles.set(input.session.id, handle);
    return handle;
  }

  validateToolSearch() { toolSearchConfiguration(this.toolSearchDependencies); }

  validateWebSearch(handle: object) { assertServerWebSearch((handle as Handle).session.model); }

  async send(handle: object, message: string, emit: (event: AgentEvent) => void, onAssistantStream?: () => void, references?: import("@/domain/message-references").ReferenceContent, allowProjectWrite = false, webSearch = false, toolSearch = false, tools?: ToolRun) {
    const piHandle = handle as Handle;
    await this.refreshHandle(piHandle);
    const previousContext=piHandle.contextFingerprint;
    const context=piHandle.refreshContext();piHandle.contextFingerprint=JSON.stringify(context);
    if(piHandle.promptDirty||previousContext!==piHandle.contextFingerprint){piHandle.session.setActiveToolsByName(piHandle.session.getActiveToolNames());piHandle.promptDirty=false;}
    if(piHandle.deleting)throw new DomainError("REQUEST_ABORTED","会话正在删除",409,true);
    if(webSearch)this.validateWebSearch(handle);
    if(toolSearch)this.validateToolSearch();
    const readOnly = piHandle.input.nativeCodingTools && !piHandle.input.workspace && !allowProjectWrite;
    const originalTools = tools || readOnly ? piHandle.session.getActiveToolNames() : null;
    const turn: TurnState = {
      publicText: "",
      toolDetails: new Map(),
    };
    let assistantStreamSeen = false,settled=false,settledAborted=false,promptStarted=false;
    let requestFailure: unknown;
    const temporary = new WeakMap<object, string>();
    let currentTemporary: string | null = null;
    const pendingLinks: Promise<void>[] = [];
    const unsubscribe = piHandle.session.subscribe((event) => {
      if(event.type==='agent_settled'){settled=true;settledAborted=event.aborted;}
      const message = "message" in event && event.message && typeof event.message === "object" ? event.message : null;
      if (event.type === "message_start" && message) { currentTemporary = randomUUID(); temporary.set(message, currentTemporary); }
      const temporaryId = message ? temporary.get(message) ?? currentTemporary : currentTemporary;
      emit({ type: "pi_event", piType: event.type, payload: JSON.parse(JSON.stringify(event)), temporaryId });
      if (event.type === "message_end" && message && temporaryId) {
        pendingLinks.push(new Promise<void>(resolve => setImmediate(() => {
          const entry = piHandle.manager.getEntries().find(item => item.type === "message" && item.message === message);
          if (entry) emit({ type: "entry_link", entryId: entry.id, temporaryId });
          resolve();
        })));
        currentTemporary = null;
      }
      if (!assistantStreamSeen && event.type === "message_update") {
        assistantStreamSeen = true;
        onAssistantStream?.();
      }
      mapEvent(event as PiEvent, emit, turn, piHandle.cwd);
    });
    piHandle.imageDispatch = { sent: new Set(), unconfirmed: false };
    try {
      const configuredTools=tools?.checkPath&&tools.checkWritePath?{...tools,checkPath:sessionAttachmentReadPolicy(tools.checkPath,piHandle.session.sessionId),checkWritePath:sessionAttachmentReadPolicy(tools.checkWritePath,piHandle.session.sessionId,true)}:tools;
      piHandle.configureTools(configuredTools);
      if (originalTools) {
        const selected = tools?.enabledTools ?? originalTools;
        piHandle.session.setActiveToolsByName(readOnly ? selected.filter(name => name === 'read' || isImageTool(name)) : selected.filter(name => !toolSearchNames.includes(name)));
      }
      piHandle.searchScope.begin(webSearch, emit);
      piHandle.toolSearchScope.begin(toolSearch && (!tools || !readOnly), piHandle.session);
      const referenceTurnId = piHandle.referenceScope.begin();
      await appendMessageReferences(piHandle.session, references, referenceTurnId, this.attachmentRoot, Boolean(tools?.checkWritePath));
      if(piHandle.deleting)throw new DomainError("REQUEST_ABORTED","会话正在删除",409,true);
      promptStarted=true;
      piHandle.acceptingSteer=true;
      await piHandle.session.prompt(message, { expandPromptTemplates: false });
      await piHandle.session.waitForIdle();
      if(!settled||!piHandle.session.isIdle)throw new DomainError('REQUEST_UNKNOWN','模型或工具循环终结尚未确认',409,true);
      if(settledAborted)throw new DomainError('REQUEST_ABORTED','请求已停止',409,true);
      const last=piHandle.session.messages.filter(item=>item.role==="assistant").at(-1) as {stopReason?:string;errorMessage?:string} | undefined;
      if(last?.stopReason==="error") { if(/(?:does not|doesn't|do not|not|unsupported|cannot|can't).{0,60}(?:support|accept|process).{0,40}(?:image|vision)|(?:image|vision).{0,60}(?:not supported|unsupported|not allowed)|unsupported.{0,30}(?:image|vision)/i.test(last.errorMessage??""))throw new DomainError('MODEL_IMAGE_UNSUPPORTED','当前模型不支持此图片输入，请切换模型后重试',422,true);if(/context|token.*limit|maximum.*length/i.test(last.errorMessage??""))throw new DomainError("CONTEXT_LIMIT_REACHED","原生上下文已满，请在检查中手动压缩后重新发送",409,true);throw new DomainError("MODEL_REQUEST_FAILED", "模型请求失败，请在Session设置中切换模型或检查供应商配置后，以新请求重新发送",503,true); }
      if(last?.stopReason==="aborted")throw new DomainError("REQUEST_ABORTED","请求已停止",409,true);
    } catch(error) {
      requestFailure=error;
      throw error;
    } finally {
      piHandle.acceptingSteer=false;
      await Promise.allSettled([...(piHandle.steeringWrites??[])]);
      const cleared=piHandle.session.clearQueue();
      if(cleared.steering.length||(piHandle.discardedSteering??0)>0)emit({type:'steering_cleared'});
      piHandle.discardedSteering=0;
      if(promptStarted)await piHandle.session.waitForIdle();
      await Promise.all(pendingLinks);
      piHandle.searchScope.end();
      try { await piHandle.toolSearchScope.end(); }
      finally {
        piHandle.referenceScope.end();
        piHandle.configureTools();
        if(originalTools)piHandle.session.setActiveToolsByName(originalTools);
        unsubscribe();
        try { persistManager(piHandle.manager); }
        finally {
          piHandle.imageLocked = false;
          piHandle.imageDispatch = undefined;
          piHandle.activeImages.clear();
        }
        // Only certify after every cleanup step and durable transcript write succeeds.
        if(requestFailure instanceof DomainError&&requestFailure.code!=='REQUEST_UNKNOWN'&&settled&&piHandle.session.isIdle){
          Object.assign(requestFailure,{requestSettled:true});
        }
      }
    }
  }

  isCompacting(handle: object) { return (handle as Handle).session.isCompacting; }
  isBusy(handle: object) { return !(handle as Handle).session.isIdle; }

  subscribe(handle: object, listener: (event: AgentEvent) => void) {
    const pi = handle as Handle;
    return subscribeNativeSession(pi.session, pi.manager, listener);
  }

  steeringQueue(handle: object) { return [...(handle as Handle).session.getSteeringMessages()]; }

  async steer(handle: object, content: string) {
    const value=handle as Handle;
    if(value.deleting)throw new DomainError('SESSION_BUSY','会话正在删除',409,true);
    if(value.session.isCompacting)throw new DomainError('SESSION_BUSY','会话正在压缩',409,true);
    if (value.imageLocked) throw new DomainError('SESSION_BUSY', '正在处理图片，当前会话已锁定', 409, true);
    if(!value.acceptingSteer||value.session.isIdle)throw new DomainError('SESSION_NOT_RUNNING','当前没有可纠正的运行请求',409,true);
    const work=value.session.steer(content);
    (value.steeringWrites??=new Set()).add(work);
    try {
      await work;
      if(!value.acceptingSteer||value.imageLocked||value.deleting||value.session.isIdle){value.discardedSteering=(value.discardedSteering??0)+value.session.clearQueue().steering.length;throw new DomainError('REQUEST_ABORTED','运行已结束，未消费的纠正已清除',409,true);}
    } finally {value.steeringWrites.delete(work);}
  }

  async interrupt(handle: object) {
    const value=handle as Handle;
    value.acceptingSteer=false;
    await value.session.abort();
    await Promise.allSettled([...(value.steeringWrites??[])]);
    value.discardedSteering=(value.discardedSteering??0)+value.session.clearQueue().steering.length;
  }

  async stopForDeletion(handle: object) {
    const value=handle as Handle;
    value.deleting=true;
    try {
      value.session.abortCompaction();
      await this.interrupt(handle);
      await value.session.waitForIdle();
    } catch(error) { value.deleting=false;throw error; }
  }

  async readTree(input: SessionRuntimeInput) {
    const live = this.handles.get(input.session.id);
    if (live) return this.snapshot(input).tree;
    const ref = input.session.nativeRef;
    if (typeof ref?.sessionFile !== "string" || typeof ref.sessionId !== "string") throw new DomainError("NO_NATIVE_REF", "Pi 原生历史缺失", 409, true);
    return readTreeFile(ref.sessionFile, input.workingDirectory, ref.sessionId);
  }

  async readMessages(input: SessionRuntimeInput) {
    let manager: SessionManager;
    const live=this.handles.get(input.session.id);
    if(live)manager=live.manager;
    else if (input.session.nativeRef?.sessionFile && typeof input.session.nativeRef.sessionFile === "string") {
      if(!existsSync(input.session.nativeRef.sessionFile)||statSync(input.session.nativeRef.sessionFile).size===0)throw new DomainError("NO_NATIVE_REF","Pi 原生历史缺失",409,true);
      manager = SessionManager.open(input.session.nativeRef.sessionFile, undefined, input.workingDirectory);
    } else {
      manager = SessionManager.create(input.workingDirectory);
    }
    return projectTranscriptEntries(manager.getBranch(), { workingDirectory: input.workingDirectory }).map(message => ({ ...message, sessionId: input.session.id, id: message.id || `${input.session.id}` }));
  }

  private manager(input: SessionRuntimeInput): SessionManager | null {
    const handle = this.handles.get(input.session.id);
    if (handle) return handle.manager;
    const file = input.session.nativeRef?.sessionFile;
    return typeof file === "string" ? SessionManager.open(file, undefined, input.workingDirectory) : null;
  }

  private snapshot(input: SessionRuntimeInput) {
    const handle = this.handles.get(input.session.id);
    const ref = input.session.nativeRef;
    if (!ref || typeof ref.sessionFile !== 'string' || typeof ref.sessionId !== 'string') throw new DomainError('NO_NATIVE_REF', '会话没有可读取的原生历史', 409, true);
    const restored = handle && this.restoredTrees.get(handle);
    if (handle && restored) this.restoredTrees.delete(handle);
    const native = restored
      ? rereadNativeFile(ref.sessionFile, input.workingDirectory, ref.sessionId, restored)
      : readNativeFile(ref.sessionFile, input.workingDirectory, ref.sessionId);
    if (!native.endsWithNewline) throw new DomainError('SESSION_TREE_READ_FAILED', '原生历史末尾不完整', 500, true);
    const entries = native.entries.slice(1) as SessionEntry[];
    if (handle) {
      // Only normalize entries with in-memory differences such as undefined fields.
      const live = [handle.manager.getHeader(), ...handle.manager.getEntries()];
      if (live.length !== native.entries.length || live.some((item, index) => {
        const stored = native.entries[index];
        return !item || (!isDeepStrictEqual(item, stored) && !isDeepStrictEqual(JSON.parse(JSON.stringify(item)), stored));
      })) {
        throw new DomainError('REQUEST_UNKNOWN', '内存树与原生文件不一致，不能生成快照', 409, true);
      }
    }
    const leaf = handle ? handle.manager.getLeafId() : entries.at(-1)?.id ?? null;
    if (leaf !== null && !entries.some(entry => entry.id === leaf)) throw new DomainError('SESSION_TREE_READ_FAILED', '原生会话活动叶子无效', 500, true);
    return { header: native.header, entries, leaf, tree: { ...native.tree, activeLeafId: leaf }, sessionFile: ref.sessionFile, cwd: input.workingDirectory };
  }


  preview(session:{nativeRef:JsonObject|null;createdAt:string}):SessionPreview {
    if(!session.nativeRef)return sessionPreview([],session.createdAt);
    const key=JSON.stringify([session.nativeRef.sessionFile,session.nativeRef.cwd,session.nativeRef.sessionId,session.createdAt]);
    try {
      const ref=session.nativeRef;
      if(typeof ref.sessionFile!=='string'||typeof ref.cwd!=='string'||typeof ref.sessionId!=='string')throw new Error('invalid identity');
      const fingerprint=()=>{
        const stat=statSync(ref.sessionFile as string,{bigint:true});
        if(!stat.isFile())throw new Error('invalid history file');
        return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
      };
      const before=fingerprint(),cached=this.previews.get(key);
      if(cached?.fingerprint===before){
        this.previews.delete(key);this.previews.set(key,cached);
        return {...cached.value};
      }
      this.previews.delete(key);
      const snapshot=readTreeFile(ref.sessionFile,ref.cwd,ref.sessionId);
      const value=sessionPreview(snapshot.entries.map(item=>item.entry),session.createdAt);
      if(before!==fingerprint())throw new Error('history changed during preview');
      this.previews.set(key,{fingerprint:before,value});
      if(this.previews.size>256)this.previews.delete(this.previews.keys().next().value!);
      return {...value};
    } catch {
      this.previews.delete(key);
      return {lastUserInput:null,lastActivityAt:null,previewUnavailable:true};
    }
  }

  async models(input: SessionRuntimeInput): Promise<import('@/domain/session-tools').SessionModelView> {
    const configuration = await this.configuredModel();
    const available = new Set((await configuration.runtime.getAvailable()).map(model => model.provider + '\0' + model.id));
    let selected: { provider: string; modelId: string } | null = null;
    let thinkingLevel:SessionThinkingLevel|null=null;
    if (input.session.nativeRef) {
      const snapshot = this.snapshot(input);
      const entry = branchEntries(snapshot.entries, snapshot.leaf).findLast(entry => entry.type === 'model_change');
      if (entry?.type === 'model_change') selected = { provider: entry.provider, modelId: entry.modelId };
      const thinking=branchEntries(snapshot.entries,snapshot.leaf).findLast(entry=>entry.type==='thinking_level_change');
      if(thinking?.type==='thinking_level_change'&&sessionThinkingLevels.includes(thinking.thinkingLevel as SessionThinkingLevel))thinkingLevel=thinking.thinkingLevel as SessionThinkingLevel;
    }
    const live = this.handles.get(input.session.id)?.session.model;
    selected = live ? { provider: live.provider, modelId: live.id } : selected;
    const currentAvailable = !!selected && available.has(selected.provider + '\0' + selected.modelId) && (configuration.models??configuration.runtime.getModels()).some(model=>model.provider===selected!.provider&&model.id===selected!.modelId);
    return {
      thinkingLevel:this.handles.get(input.session.id)?.session.thinkingLevel??thinkingLevel,
      current: selected ? { ...selected, available: currentAvailable, unavailableReason: currentAvailable ? null : 'MODEL_UNAVAILABLE' } : null,
      defaults: configuration.defaults ?? {provider:null,modelId:null},
      models: (configuration.models??configuration.runtime.getModels()).map(model => ({ provider: model.provider, modelId: model.id, name: model.name, reasoning: model.reasoning, thinkingLevels:getSupportedThinkingLevels(model), input: [...model.input], contextWindow: model.contextWindow > 0 ? model.contextWindow : null, maxTokens: model.maxTokens > 0 ? model.maxTokens : null, available: available.has(model.provider + '\0' + model.id), unavailableReason: available.has(model.provider + '\0' + model.id) ? null : 'MODEL_UNAVAILABLE' })),
      sources: configuration.configuration ?? { models: 'native', settings: 'native' },
      canSwitch: true,
      unavailableReason: null,
    };
  }

  async switchModel(input: SessionRuntimeInput, identity: SessionModelSelection) {
    try{const configuration=await this.configuredModel();const target=await resolveConfiguredModel(configuration,identity);if(identity.thinkingLevel!==undefined&&!getSupportedThinkingLevels(target).includes(identity.thinkingLevel))throw new DomainError('INVALID_INPUT','所选模型不支持该思考等级',400,true);}catch(error){if(error instanceof DomainError)Object.assign(error,{noSideEffects:true});throw error;}
    let handle = this.handles.get(input.session.id);
    if (handle && !handle.session.isIdle) throw new DomainError('SESSION_BUSY', '会话正在执行', 409, true);
    if (!handle) handle = await this.restore({ ...input, selectedModel: identity }) as Handle;
    await this.refreshHandle(handle,identity);
    if(identity.thinkingLevel!==undefined){
      if(!handle.session.getAvailableThinkingLevels().includes(identity.thinkingLevel))throw new DomainError('REQUEST_UNKNOWN','模型支持等级在应用期间发生变化，请核对当前设置',409,true);
      handle.session.setThinkingLevel(identity.thinkingLevel);
      if(handle.session.thinkingLevel!==identity.thinkingLevel)throw new DomainError('REQUEST_UNKNOWN','思考等级结果尚未确认',409,true);
    }
    persistManager(handle.manager);
    return this.models(input);
  }

  async fork(input: SessionRuntimeInput, entryId: string, directory: string) {
    const snapshot = this.snapshot(input);
    const digest = fileDigest(snapshot.sessionFile), leaf = this.handles.get(input.session.id)?.manager.getLeafId();
    if (!snapshot.entries.some(entry => entry.id === entryId)) throw new DomainError('NOT_FOUND', '节点不属于该会话树', 404, true);
    const result = prepareFork(snapshot, entryId, directory);
    const refs = branchImageReferences(branchEntries(snapshot.entries, entryId));
    let copied = false;
    try {
      await copySessionOriginals(snapshot.header.id, result.sessionId, refs, this.attachmentRoot);
      copied = refs.size > 0;
      if (fileDigest(snapshot.sessionFile) !== digest || this.handles.get(input.session.id)?.manager.getLeafId() !== leaf) throw new DomainError('REQUEST_UNKNOWN', '派生期间源会话发生变化', 409, true);
      return result;
    } catch (error) {
      rmSync(result.sessionFile, { force: true });
      if (copied) rmSync(sessionFileDirectory(result.sessionId, this.attachmentRoot), { force: true, recursive: true });
      throw error;
    }
  }

  validateForkCandidate(input:SessionRuntimeInput,candidate:JsonObject,entryId:string):JsonObject {
    const source=this.snapshot(input),expected=branchEntries(source.entries,entryId);
    if(typeof candidate.sessionFile!=='string'||typeof candidate.sessionId!=='string'||candidate.cwd!==input.workingDirectory||candidate.sessionFile===source.sessionFile||candidate.sessionId===source.header?.id)throw new DomainError('REQUEST_UNKNOWN','候选原生身份无效',409,true);
    const native=readNativeFile(candidate.sessionFile,input.workingDirectory,candidate.sessionId);
    if(!native.endsWithNewline||native.header.parentSession!==source.sessionFile||canonical(native.entries.slice(1))!==canonical(expected))throw new DomainError('REQUEST_UNKNOWN','候选内容与源节点路径不一致',409,true);
    const reopened=SessionManager.open(candidate.sessionFile);
    if(reopened.getLeafId()!==entryId||canonical(reopened.getBranch())!==canonical(expected))throw new DomainError('REQUEST_UNKNOWN','候选无法恢复精确分支',409,true);
    return {fileSha256:fileDigest(candidate.sessionFile),entryIds:expected.map(entry=>entry.id),sourcePathSha256:hash(canonical(expected))};
  }

  async export(input: SessionRuntimeInput, format: 'html'|'jsonl', scope: 'tree'|'branch') {
    const snapshot = this.snapshot(input);
    const entries = scope === 'tree' ? snapshot.entries : branchEntries(snapshot.entries, snapshot.leaf);
    return renderSessionExport(snapshot.header!, entries, format, input.session.id + ' · ' + scope);
  }

  readContextContent(sessionId:string):NativeContextContent {
    const handle=this.handles.get(sessionId);
    if(!handle)throw new DomainError('RUNTIME_NOT_OPEN','会话尚未连接，请先打开会话后查看上下文',409,true);
    const session=handle.session;
    // Read only public SDK state. Do not refresh or prepare a future request here.
    return structuredClone({
      readAt:new Date().toISOString(),
      activity:session.isCompacting?'compacting':session.isIdle?'idle':'running',
      // SDK's getter rebuilds its default when forceSystemPrompt is an empty string.
      systemPrompt:effectiveAssistantPrompt(session.messages,handle.input.session.assistantConfiguration,handle.input.assistantContext?.prompt??handle.input.workspace?.prompt??'',promptBehavior(handle.input),handle.readDefaultPrompt),
      messages:session.messages,
      tools:session.state.tools.map(tool=>({name:tool.name,description:tool.description,parameters:tool.parameters})),
    });
  }

  async inspect(input: SessionRuntimeInput): Promise<NativeContextInspection> {
    if (!input.session.nativeRef) return emptyInspection("Session 尚未启动");
    const handle = this.handles.get(input.session.id);
    if (!handle) return emptyInspection("会话尚未连接，暂无实时用量");
    const branch=handle.manager.getBranch();
    const usage=handle.session.getContextUsage();
    const tokens=usage?.tokens ?? null;
    const window=handle.session.model?.contextWindow && handle.session.model.contextWindow > 0 ? handle.session.model.contextWindow : null;
    const result=emptyInspection("暂无可靠用量");
    result.runtimeReady=true;
    result.autoCompactionEnabled=handle.session.autoCompactionEnabled;
    result.sessionState=input.session.state;
    result.usage={usedTokens:tokens,contextWindowTokens:window,remainingTokens:tokens!==null&&window!==null?Math.max(0,window-tokens):null,usageRatio:tokens!==null&&window!==null?tokens/window:null,measurement:tokens===null?"unavailable":"estimated",measuredAt:tokens===null?null:new Date().toISOString(),freshness:tokens===null?"unavailable":"current"};
    const entries=handle.manager.getBranch();
    const compactionIndex=entries.findLastIndex(entry=>entry.type==="compaction");
    const previous=entries[compactionIndex];
    const firstKept=previous?.type==="compaction"?entries.findIndex(entry=>entry.id===previous.firstKeptEntryId):0;
    const start=firstKept>=0?firstKept:compactionIndex+1;
    const cut=findCutPoint(entries,start,entries.length,handle.session.settingsManager.getCompactionSettings().keepRecentTokens);
    const hasSource=cut.firstKeptEntryIndex>start && entries.at(-1)?.type!=="compaction";
    result.canClear = input.session.state === "idle" && handle.session.isIdle && handle.manager.buildSessionContext().messages.length>0;
    result.clearUnavailableReason=result.canClear?null:!handle.session.isIdle?"会话正在运行":"当前没有可清空的消息上下文";
    result.canCompact = input.session.state === "idle" && handle.session.isIdle && hasSource;
    result.unavailableReason = result.canCompact ? null : !hasSource ? "原生会话较短或已经压缩，无需压缩" : "当前 Session 不可压缩";
    result.lastCompactedAt = handle.manager.getBranch().filter(entry => entry.type === "compaction").at(-1)?.timestamp ?? null;
    return result;
  }

  async compact(handle: object) {
    await this.refreshHandle(handle as Handle);
    if((handle as Handle).deleting)throw new DomainError("REQUEST_ABORTED","会话正在删除",409,true);
    const pi = (handle as Handle).session;
    if (!pi.isIdle) throw new DomainError("SESSION_BUSY","Session 正在运行",409,true);
    const manager=(handle as Handle).manager,before=new Set(manager.getEntries().filter(entry=>entry.type==='compaction').map(entry=>entry.id));
    let settled=false,aborted=false;
    const unsubscribe=pi.subscribe(event=>{if(event.type==='compaction_end'){settled=true;aborted=event.aborted;}});
    try { await pi.compact();if(!settled||aborted||!pi.isIdle||!manager.getEntries().some(entry=>entry.type==='compaction'&&!before.has(entry.id)))throw new DomainError('REQUEST_UNKNOWN','压缩缺少可靠终结或新增原生结果',409,true);persistManager(manager); }
    catch(error) {if(settled&&aborted&&pi.isIdle){persistManager(manager);throw new DomainError('REQUEST_ABORTED','压缩已取消',409,true);}const message=error instanceof Error?error.message:"";if(/Nothing to compact|Already compacted/i.test(message))throw new DomainError("NOTHING_TO_COMPACT","原生会话较短或已经压缩，无需压缩",409,true);throw error; }
    finally{unsubscribe();}
  }

  async clearContext(handle:object) {
    const value=handle as Handle;
    await this.refreshHandle(value);
    if(value.deleting||!value.session.isIdle)throw new DomainError("SESSION_BUSY","会话正在运行或删除",409,true);
    if(!value.manager.buildSessionContext().messages.length)throw new DomainError("NOTHING_TO_CLEAR","当前没有可清空的消息上下文",409,true);
    const model=value.session.model;
    if(!model)throw new DomainError("MODEL_UNAVAILABLE","当前模型不可用",409,true);
    const previousLeafId=value.manager.getLeafId();
    value.manager.resetLeaf();
    value.manager.appendModelChange(model.provider,model.id);
    value.manager.appendThinkingLevelChange(value.session.thinkingLevel);
    value.manager.appendCustomEntry("context_cleared",{previousLeafId});
    persistManager(value.manager);
    value.session.refreshContext();
  }

  cancelCompaction(handle:object) { (handle as Handle).session.abortCompaction(); }

  async close(handle: object) {
    const piHandle = handle as Handle;
    piHandle.acceptingSteer=false;
    await Promise.allSettled([...(piHandle.steeringWrites??[])]);
    piHandle.session.clearQueue();
    try { piHandle.session.dispose(); await piHandle.network?.close(); }
    catch(error) { piHandle.deleting=false;throw error; }
    for (const [sessionId, value] of this.handles) {
      if (value === piHandle) this.handles.delete(sessionId);
    }
  }

  getHandle(sessionId: string, input?: SessionRuntimeInput) {
    const handle = this.handles.get(sessionId);
    if (!input) return handle;
    if(handle&&handle.input.workingDirectory===input.workingDirectory&&handle.input.nativeCodingTools===input.nativeCodingTools&&handle.input.allowProjectRead===input.allowProjectRead&&handle.input.allowProjectWrite===input.allowProjectWrite){
      const changed=handle.input.assistantContext?.key!==input.assistantContext?.key||handle.input.callerContext!==input.callerContext||!sameRuntimeConfiguration(handle.input,input);
      if(changed){if(!handle.session.isIdle)throw new DomainError('SESSION_BUSY','当前不能更新助手配置',409,true);Object.assign(handle.input,input);handle.promptDirty=true;}
      return handle;
    }
    if (handle) {
      if(!handle.session.isIdle)throw new DomainError("SESSION_BUSY","当前 Pi 正在运行，不能替换配置",409,true);
      handle.session.dispose();
      void handle.network?.close();
      this.handles.delete(sessionId);
    }
    return undefined;
  }
}

export const piSessionRuntime = new PiSessionRuntime(undefined, {}, id => ({documents:sessionContextFiles.documents(id)}));
