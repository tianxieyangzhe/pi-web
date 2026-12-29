import {applicationChanges} from './application-changes';
import {sessionFileChanges} from './session-file-changes';
import {switchSessionAssistant} from './session-assistant-service';
import {projectAssistantContext} from './assistant-context';
import { createSessionRunMetrics, sessionTokenUsage, latestRunTokenUsage } from './session-run-metrics';
import { SessionEvents } from "./session-events";
import { changeSessionContextFiles } from "./session-context-files-service";
import type { SessionContextFilesStore } from "./ports/session-context-files";
import {requireProjectAssistant} from "@/domain/assistant";
import { DomainError, isKnownMessageFailure } from "@/domain/errors";
import type { AgentEvent, Session } from "@/domain/models";
import type { SessionCatalogPort, SessionRepositoryPort } from "@/application/ports/core";
import type { ProjectRepositoryPort } from "@/application/ports/catalog";
import type { PiRuntimePort, SessionRuntimeInput } from "@/application/ports/pi-runtime";

import { currentIdentity } from './user-actor';
import { userFileContext } from './user-files-service';
import { releaseSession, assertSessionAvailable, isSessionDeleting, runSessionDeletion, waitForSessionUnlock, sessionLocks as locks, acquireSession,acquireProjectWrite,projectWriteRoots } from "./session-lock";
import { createProjectMessageTiming } from "./project-message-timing";
import { parseMessageReferences, type ProjectMessageReference, type ProjectReferenceTarget } from "@/domain/message-references";

class EventQueue {
  private values: AgentEvent[] = [];
  private waiters: Array<(value: AgentEvent | null) => void> = [];
  private ended = false;

  push(value: AgentEvent) {
    const waiter = this.waiters.shift();
    if (waiter) waiter(value);
    else this.values.push(value);
  }

  end() {
    this.ended = true;
    for (const waiter of this.waiters.splice(0)) waiter(null);
  }

  async next(): Promise<AgentEvent | null> {
    const value = this.values.shift();
    if (value) return value;
    if (this.ended) return null;
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

export function createSessionExecutionService(dependencies: {
  assistants?:import("./ports/session-assistant").SessionAssistantAccess;
  contextFiles?: SessionContextFilesStore;
  readContextFile?: Parameters<SessionContextFilesStore["add"]>[3];
  assertContextWritable?: (projectId:string,id:string)=>void;
  sessions: SessionRepositoryPort;
  catalog: SessionCatalogPort;
  projects: ProjectRepositoryPort;
  resolveProjectReference?: (reference: ProjectMessageReference) => ProjectReferenceTarget;
  runtime: PiRuntimePort;
  openHistory?:import('./ports/session-open-history').SessionOpenHistory;
}) {
  const { sessions, catalog, projects, runtime } = dependencies;
  const runBoundaries=new Map<string,{runId:string;before:string[];after?:string[];complete:boolean}>();
  const controls = new Map<string, {
    cancelRequested: boolean;
    handle?: object;
    interruptPromise?: Promise<void>;
    done: Promise<void>;
    complete: () => void;
  }>();

  const steering = new Map<string,Set<Promise<void>>>();
  const closing=new Set<string>();
  const openings = new Map<string, Promise<object | null>>();
  const leases = new Map<string, { sessionId: string; expires: number }>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const idempotency = new Map<string, { sessionId: string; expires: number; promise: Promise<{ leaseId: string; status: string; outcome: string | null }> }>();
  function hasLease(id: string) {
    const now = Date.now();
    for (const [key, lease] of leases) if (lease.expires <= now) leases.delete(key);
    return [...leases.values()].some(lease => lease.sessionId === id);
  }
  function clearTimer(id: string) { const timer = timers.get(id); if (timer) clearTimeout(timer); timers.delete(id); }
  function schedule(id: string) {
    clearTimer(id);
    if(isSessionDeleting(id))return;
    if (hasLease(id)) {
      const expiry = Math.min(...[...leases.values()].filter(l => l.sessionId === id).map(l => l.expires));
      const timer = setTimeout(() => schedule(id), Math.max(1, expiry - Date.now())); timer.unref?.(); timers.set(id, timer); return;
    }
    if (openings.has(id)) return;
    if (!controls.has(id) && locks.has(id)) {
      const timer = setTimeout(() => schedule(id), 1000); timer.unref?.(); timers.set(id, timer); return;
    }
    if (controls.has(id)) return;
    const handle = runtime.getHandle(id); if (handle) { observed.get(id)?.unsubscribe(); observed.delete(id); void runtime.close(handle); }
  }
  function forgetDeleted(id:string) {
    for (const [key,lease] of leases) if(lease.sessionId===id)leases.delete(key);
    for (const [key,record] of idempotency) if(record.sessionId===id)idempotency.delete(key);
    events.closeSession(id,'deleted');
    observed.get(id)?.unsubscribe(); observed.delete(id); clearTimer(id); runBoundaries.delete(id);
  }
  function assertLease(id: string, leaseId: string | null) {
    assertSessionAvailable(id);
    const lease = leaseId ? leases.get(leaseId) : undefined;
    if (!lease || lease.sessionId !== id || lease.expires <= Date.now()) throw new DomainError("RUNTIME_NOT_OPEN", "请先打开项目会话", 409, true);
  }

  const observed = new Map<string, { handle: object; unsubscribe: () => void }>();
  const events = new SessionEvents({ assertLease, renew: (id, leaseId) => {
    assertLease(id, leaseId); leases.get(leaseId)!.expires = Date.now() + 120_000; schedule(id);
  }, release: (id, leaseId) => { if (leases.get(leaseId)?.sessionId === id) { leases.delete(leaseId); schedule(id); } } },undefined,id=>{
    const handle = runtime.getHandle(id);
    return { running: controls.has(id), compacting: !!(handle && runtime.isCompacting?.(handle)),
      ...(sessions.get(id)?.state === 'unavailable' ? { status: 'unavailable' } : handle ? { status: 'ready' } : {}),
      image: handle ? runtime.imageActivity?.(handle) ?? null : null,
      steering: handle ? runtime.steeringQueue?.(handle) ?? [] : [] };
  });
  function assertImageUnlocked(id: string) {
    const handle = runtime.getHandle(id);
    if (handle && runtime.imageActivity?.(handle)) throw new DomainError('SESSION_BUSY', '正在处理图片，当前会话已锁定', 409, true);
  }
  function observe(id: string, handle: object) {
    if (observed.get(id)?.handle === handle) return;
    observed.get(id)?.unsubscribe();
    if (runtime.subscribe) observed.set(id, { handle, unsubscribe: runtime.subscribe(handle, event => events.agent(id, event)) });
  }

  function session(id: string): Session {
    const value = sessions.get(id);
    if (!value) throw new DomainError("NOT_FOUND", "项目工作线不存在", 404, true);
    return value;
  }

  function projectRole(value:Session){return requireProjectAssistant(catalog.getAgent(value.agentId??'agent_default'),'project',value.projectId);}

  function runtimeInput(value: Session, allowProjectWrite = false, requireActive=false): SessionRuntimeInput {
    const project = projects.get(value.projectId);
    if (!project || project.status !== "active") {
      throw new DomainError("PROJECT_UNAVAILABLE", "项目不存在或当前不可用", 409, true);
    }
    const role = dependencies.assistants?.resolve({scope:"project",ownerId:value.projectId,sessionId:value.id},requireActive) ?? (dependencies.assistants?null:projectRole(value));
    for (const id of value.mcpIds) {
      if (catalog.getMcp(id)?.status !== "active") {
        throw new DomainError("MCP_UNAVAILABLE", `MCP ${id} 已不可用`, 409, true);
      }
    }
    if (value.mcpIds.length > 0) {
      throw new DomainError("MCP_RUNTIME_UNAVAILABLE", "MCP 客户端尚未安装", 503, true);
    }
    const identity = currentIdentity();
    const callerContext = identity && identity.user.name !== 'admin' ? userFileContext(identity.user.name) : undefined;
    return {
      session: { ...value, assistantConfiguration: role },
      projectName: project.name,
      assistantContext:projectAssistantContext(role,project),
      allowProjectRead: true,
      nativeCodingTools: !callerContext,
      workingDirectory: project.rootPath,
      allowProjectWrite: allowProjectWrite && !callerContext,
      callerContext,
    };
  }

  return {
    referenceContractVersion: 6,
    assistant(sessionId:string){const value=session(sessionId);if(!dependencies.assistants)throw new DomainError('SERVICE_RESTART_REQUIRED','助手服务需要重新加载',503,true);return dependencies.assistants.read({scope:'project',ownerId:value.projectId,sessionId});},
    changeAssistant(sessionId:string,body:Record<string,unknown>,etag:string,lease:string|null){
      const value=session(sessionId);assertLease(sessionId,lease);
      if(projects.get(value.projectId)?.status!=='active')throw new DomainError('PROJECT_UNAVAILABLE','项目不可用',409,true);
      dependencies.assertContextWritable?.(value.projectId,sessionId);
      if(controls.has(sessionId)||openings.has(sessionId)||closing.has(sessionId))throw new DomainError('SESSION_BUSY','会话正在运行或切换',409,true);
      if(!dependencies.assistants)throw new DomainError('SERVICE_RESTART_REQUIRED','助手服务需要重新加载',503,true);
      acquireSession(sessionId);
      try {
        const result=switchSessionAssistant(dependencies.assistants,runtime,{scope:'project',ownerId:value.projectId,sessionId},body,etag,()=>runtimeInput(value,true,true));
        events.agent(sessionId,{type:'context_changed'});
        return result;
      } finally { releaseSession(sessionId); }
    },
    contextFiles(sessionId:string) {
      session(sessionId);
      if(!dependencies.contextFiles)throw new DomainError('SERVICE_RESTART_REQUIRED','参考文件服务需要重新加载',503,true);
      return dependencies.contextFiles.read(sessionId);
    },
    changeContextFiles(sessionId:string,method:'POST'|'DELETE',body:Record<string,unknown>,etag:string,lease:string|null) {
      const value=session(sessionId);assertLease(sessionId,lease);runtimeInput(value);
      dependencies.assertContextWritable?.(value.projectId,sessionId);
      if(controls.has(sessionId)||openings.has(sessionId)||closing.has(sessionId))throw new DomainError('SESSION_BUSY','会话正在运行或切换',409,true);
      if(!dependencies.contextFiles||!dependencies.readContextFile)throw new DomainError('SERVICE_RESTART_REQUIRED','参考文件服务需要重新加载',503,true);
      acquireSession(sessionId);
      try{const result=changeSessionContextFiles(dependencies.contextFiles,sessionId,method,body,etag,reference=>{
        if(reference.projectId!==value.projectId)throw new DomainError('REFERENCE_OUTSIDE_SCOPE','参考文件不属于当前会话',403,true);
        return dependencies.readContextFile!(reference);
      });applicationChanges.publish({topic:"context-files",key:sessionId});events.agent(sessionId,{type:"context_changed"});return result;}finally{releaseSession(sessionId);}
    },
    hasLease,
    deletion: {
      assertIdle(id:string) {
        assertSessionAvailable(id);
        const handle=runtime.getHandle(id);
        if(controls.has(id)||openings.has(id)||closing.has(id)||locks.has(id)||steering.get(id)?.size||
          (handle&&(runtime.isBusy?.(handle)||runtime.isCompacting?.(handle)||runtime.imageActivity?.(handle))))
          throw new DomainError('SESSION_BUSY','项目有正在执行的操作，请结束后再删除',409,true);
      },
      forgetDeleted(id:string) {
        forgetDeleted(id);
        const handle=runtime.getHandle(id);
        if(handle)void runtime.close(handle).catch(error=>console.error('释放已删除项目的会话失败',error));
      },
    },
    async open(sessionId: string, key: string, readOnly = false) {
      assertSessionAvailable(sessionId);
      if (closing.has(sessionId)) throw new DomainError('SESSION_BUSY', '会话正在关闭或删除', 409, true);
      session(sessionId);
      const now = Date.now();
      for (const [storedKey, record] of idempotency) if (record.expires <= now) idempotency.delete(storedKey);
      const scopedKey = sessionId + ":" + key;
      const existing = idempotency.get(scopedKey);
      if (existing) { if (existing.sessionId !== sessionId) throw new DomainError("IDEMPOTENCY_CONFLICT", "幂等键已用于其他会话", 409, true); return existing.promise; }
      clearTimer(sessionId);
      const promise = (async () => {
        let opening = openings.get(sessionId);
        if (!opening) {
          opening = (async () => {
            const value = session(sessionId);
            if (readOnly) {
              if (!value.nativeRef) throw new DomainError("NO_NATIVE_REF", "会话没有原生历史", 409, true);
              if (!runtime.readTree) throw new DomainError("SESSION_TREE_READ_FAILED", "原生树读取不可用", 500, true);
              const project = projects.get(value.projectId); if (!project) throw new DomainError("NOT_FOUND", "项目不存在", 404, true);
              await runtime.readTree({ session: value, workingDirectory: project.rootPath, allowProjectWrite: false }); return null;
            }
            const live = runtime.getHandle(sessionId);
            if (live) {
              if(controls.has(sessionId)||locks.has(sessionId)||runtime.isBusy?.(live))return live;
              acquireSession(sessionId);
              try {await runtime.refreshModel?.(live);sessions.updateRuntime(sessionId,{state:'idle'});return live;}
              catch(error){if(error instanceof DomainError&&['MODEL_NOT_FOUND','MODEL_UNAVAILABLE'].includes(error.code)){sessions.updateRuntime(sessionId,{state:'unavailable'});return null;}throw error;}
              finally{releaseSession(sessionId);}
            }
            acquireSession(sessionId);
            try{
            const input = { ...runtimeInput(value, true), projectSession: true };
            if (value.nativeRef) {
              try { return await runtime.restore(input); }
              catch(error) { if(error instanceof DomainError && ["MODEL_NOT_FOUND","MODEL_UNAVAILABLE"].includes(error.code)) { sessions.updateRuntime(sessionId,{state:"unavailable"}); return null; } throw error; }
            }
            if (!runtime.initializeProject) throw new DomainError("RUNTIME_ERROR", "项目初始化不可用", 503, true);
            return await runtime.initializeProject(input, ref => {
              const updated = sessions.setNativeRefIfAbsent(sessionId, ref);
              if (!updated?.nativeRef) throw new DomainError("NO_NATIVE_REF", "无法保存原生 Session 身份", 409, true);
              return updated.nativeRef;
            });
            }finally{releaseSession(sessionId);}
          })().finally(() => openings.delete(sessionId));
          openings.set(sessionId, opening);
        }
        const handle = await opening;
        assertSessionAvailable(sessionId);
        if (handle) observe(sessionId, handle);
        const openedSession=session(sessionId);dependencies.openHistory?.record({scope:'project',ownerId:openedSession.projectId,sessionId});
        const leaseId = crypto.randomUUID(); leases.set(leaseId, { sessionId, expires: Date.now() + 120_000 }); schedule(sessionId);
        return { leaseId, status: !handle ? "unavailable" : controls.has(sessionId) || handle && runtime.isBusy?.(handle) ? "running" : "ready", outcome: null };
      })();
      idempotency.set(scopedKey, { sessionId, promise, expires: now + 600_000 });
      try { return await promise; } catch (error) { idempotency.delete(scopedKey); schedule(sessionId); throw error; }
    },
    events,
    observeHandle(id: string) { const handle = runtime.getHandle(id); if (handle) observe(id, handle); },
    accept(sessionId: string, instruction: string, references?: unknown, onSettled?: (error?: unknown) => void, webSearch = false, toolSearch = false, tools?: import('./tool-catalog-service').ToolRun) {
      let failure:unknown;
      const source = this.send(sessionId, instruction, undefined, references, webSearch, toolSearch, error=>{failure=error;}, tools);
      void (async () => {
        for await (const event of source) {
          if(event.type === "error"&&!failure) failure = new DomainError(event.code,event.message,409,true);
          if (!["pi_event","entry_link","complete","error"].includes(event.type)) events.agent(sessionId, event);
        }
        onSettled?.(failure);
        events.agent(sessionId, failure instanceof DomainError ? {type:"error",code:failure.code,message:failure.message,recoverable:true} : {type:"complete"});
      })().catch(error => { onSettled?.(error); events.agent(sessionId, { type: "error", code: "STREAM_ERROR", message: "无法完成会话事件同步，请重新读取历史", recoverable: true }); });
      return { accepted: true, sessionId };
    },
    heartbeat(sessionId: string, leaseId: string) {
      const lease = leases.get(leaseId);
      if (!lease || lease.sessionId !== sessionId || lease.expires <= Date.now()) throw new DomainError("RUNTIME_LEASE_EXPIRED", "会话使用权已过期", 409, true);
      lease.expires = Date.now() + 120_000; schedule(sessionId);
    },
    closeLease(sessionId: string, leaseId: string) { if (leases.get(leaseId)?.sessionId === sessionId) { leases.delete(leaseId); schedule(sessionId); } },
    assertLease,
    send(sessionId: string, instruction: string, operation?: "read" | "project_write" | "external_write", references?: unknown, webSearch = false, toolSearch = false, onFailure?: (error:unknown)=>void, tools?: import('./tool-catalog-service').ToolRun): AsyncGenerator<AgentEvent> {
      assertSessionAvailable(sessionId);
      const value = session(sessionId);
      operation ??= 'project_write';
      if (locks.has(sessionId) || ["starting", "running", "interrupting"].includes(value.state)) {
        throw new DomainError("SESSION_BUSY", "项目工作线正在运行", 409, true);
      }
      if (value.state === "unavailable") throw new DomainError("SESSION_RESTORE_REQUIRED", "项目工作线需要先恢复", 409, true);

      if (!runtime.getHandle(sessionId)) throw new DomainError("RUNTIME_NOT_OPEN", "请先打开项目会话", 409, true);
      const referenceContent = parseMessageReferences(references, new Set([value.projectId]), dependencies.resolveProjectReference, (currentIdentity()?.user.name ?? 'admin') === 'admin');
      acquireSession(sessionId);
      const timing = createProjectMessageTiming(sessionId);
      timing("accepted");
      const metrics = createSessionRunMetrics();
      let metricsFailed = false;
      let complete!: () => void;
      const control = {
        cancelRequested: false,
        handle: undefined as object | undefined,
        interruptPromise: undefined as Promise<void> | undefined,
        done: new Promise<void>((resolve) => { complete = resolve; }),
        complete: () => complete(),
      };
      controls.set(sessionId, control);
      return (async function* (): AsyncGenerator<AgentEvent> {
        let runtimeStarted = false;
        let writeRoot:string|null=null;
        try {
          const input = { ...runtimeInput(value, operation === "project_write",true), projectSession: true };
          const before=await runtime.readTree?.(input);
          runBoundaries.set(sessionId,{runId:crypto.randomUUID(),before:before?.entries.flatMap(item=>{const entry=item.entry as {id?:unknown}|undefined;return typeof entry?.id==='string'?[entry.id]:[];})??[],complete:false});
          if(operation==='project_write'){acquireProjectWrite(input.workingDirectory);writeRoot=input.workingDirectory;}
          sessions.updateRuntime(sessionId, { state: "starting" });
          runtimeStarted = true;
          yield { type: "session_state", state: "starting" };
          yield metrics.started();
          const handle = runtime.getHandle(sessionId);
          if (!handle) throw new DomainError("RUNTIME_NOT_OPEN", "请先打开项目会话", 409, true);
          observe(sessionId, handle);
          runtime.setAssistant?.(handle,input.session.assistantConfiguration,input.assistantContext);
          timing("handle_reused");
          control.handle = handle;
          if (control.cancelRequested) {
            metricsFailed = true;
            timing("cancelled");
            sessions.updateRuntime(sessionId, { state: "idle" });
            yield { type: "session_state", state: "idle" };
            yield { type: "error", code: "REQUEST_ABORTED", message: "请求已停止", recoverable: true };
            return;
          }
          sessions.updateRuntime(sessionId, { state: "running" });
          yield { type: "session_state", state: "running" };
          const queue = new EventQueue();
          timing("prompt_start");
          void runtime.send(handle, instruction, (event) => {
              if (event.type === "message_delta" && event.text) timing("first_text");
              if (event.type === "activity" && event.kind === "tool") timing("first_tool");
              if(metrics.observe(event)) queue.push({...metrics.finish(),type:'run_progress',complete:false});
              queue.push(event);
            }, () => timing("assistant_stream"), referenceContent, operation === "project_write", webSearch, toolSearch, tools)
            .then(async () => {
              const boundary=runBoundaries.get(sessionId);if(boundary){const tree=await runtime.readTree?.(input);boundary.after=tree?.entries.flatMap(({entry})=>{const id=(entry as {id?:unknown}|null)?.id;return typeof id==='string'?[id]:[];})??[];boundary.complete=true;}
              timing("completed");
              sessions.updateRuntime(sessionId, { state: "idle" });
              queue.push({ type: "session_state", state: "idle" });
              queue.push({ type: "complete" });
            })
            .catch((error) => {
              metricsFailed = true;
              onFailure?.(error);
              const cancelled = error instanceof DomainError && error.code === "REQUEST_ABORTED";
              timing(cancelled ? "cancelled" : "failed");
              const knownFailure = isKnownMessageFailure(error);
              sessions.updateRuntime(sessionId, { state: cancelled || knownFailure ? "idle" : "unavailable" });
              if (cancelled || knownFailure) queue.push({ type: "session_state", state: "idle" });
              queue.push({ type: "error", code: error instanceof DomainError ? error.code : "RUNTIME_ERROR", message: error instanceof DomainError ? error.message : "Pi Runtime 执行失败", recoverable: true });
            })
            .finally(() => queue.end());
          while (true) {
            const event = await queue.next();
            if (!event) break;
            yield event;
          }
        } catch (error) {
          metricsFailed = true;
          onFailure?.(error);
          const cancelled = error instanceof DomainError && error.code === "REQUEST_ABORTED";
          timing(cancelled ? "cancelled" : "failed");
          if (runtimeStarted) sessions.updateRuntime(sessionId, { state: cancelled || isKnownMessageFailure(error) ? "idle" : "unavailable" });
          yield {
            type: "error",
            code: error instanceof DomainError ? error.code : "RUNTIME_ERROR",
            message: error instanceof DomainError ? error.message : "Pi Runtime 执行失败",
            recoverable: error instanceof DomainError ? error.recoverable : true,
          };
        } finally {
          if (controls.get(sessionId) === control) controls.delete(sessionId);
          releaseSession(sessionId);
          if(writeRoot)projectWriteRoots.delete(writeRoot);
          control.complete();
          if (!hasLease(sessionId)) schedule(sessionId);
          yield metrics.finish(metricsFailed);
        }
      })();
    },
    async interrupt(sessionId: string) {
      assertSessionAvailable(sessionId);
      assertImageUnlocked(sessionId);
      const value = session(sessionId);
      if (!["starting", "running", "interrupting"].includes(value.state)) {
        throw new DomainError("SESSION_NOT_RUNNING", "项目工作线当前没有运行任务", 409, true);
      }
      const control = controls.get(sessionId);
      if (!control) {
        sessions.updateRuntime(sessionId, { state: "unavailable" });
        throw new DomainError("SESSION_RUNTIME_UNAVAILABLE", "运行中的项目工作线没有可控制的运行时，请先恢复会话", 409, true);
      }
      control.cancelRequested = true;
      sessions.updateRuntime(sessionId, { state: "interrupting" });
      const handle = control.handle ?? runtime.getHandle(sessionId);
      if (handle && !control.interruptPromise) control.interruptPromise = runtime.interrupt(handle);
      if (control.interruptPromise) await control.interruptPromise;
      await control.done;
    },
    async steer(sessionId: string, content: string) {
      session(sessionId);
      assertSessionAvailable(sessionId);
      const control=controls.get(sessionId);
      if(!control&&locks.has(sessionId))throw new DomainError('SESSION_BUSY','会话正在执行其他操作',409,true);
      if(!control||control.cancelRequested)throw new DomainError('SESSION_NOT_RUNNING','当前没有可纠正的运行请求',409,true);
      const handle=control.handle??runtime.getHandle(sessionId);
      if(!handle||!runtime.steer)throw new DomainError('SESSION_NOT_RUNNING','当前请求尚未进入可纠正阶段',409,true);
      const work=runtime.steer(handle,content),pending=steering.get(sessionId)??new Set<Promise<void>>();
      pending.add(work);steering.set(sessionId,pending);
      try{await work;}finally{pending.delete(work);if(!pending.size)steering.delete(sessionId);}
    },
    async restore(sessionId: string) {
      if(locks.has(sessionId))throw new DomainError("SESSION_BUSY","Session 正在回答或压缩",409,true);
      const value = session(sessionId);
      if (value.state !== "unavailable") throw new DomainError("SESSION_NOT_UNAVAILABLE", "只有不可用的项目工作线需要恢复", 409, true);
      if (!value.nativeRef) throw new DomainError("NO_NATIVE_REF", "项目工作线没有可恢复的 Pi Session", 409, true);
      acquireSession(sessionId);
      try{const previous=runtime.getHandle(sessionId);if(previous)await runtime.close(previous);const handle=await runtime.restore({...runtimeInput(value,true),projectSession:true});observe(sessionId,handle);return sessions.updateRuntime(sessionId,{state:'idle'})!;}finally{releaseSession(sessionId);}
    },
    async changes(sessionId:string,selection?:{runId:string;fileId:string}) {
      const value=session(sessionId);
      const tree=await this.messages(sessionId);
      const boundary=runBoundaries.get(sessionId);
      return sessionFileChanges(tree.entries,boundary?{runId:boundary.runId,before:boundary.before,after:boundary.after,running:controls.has(sessionId)}:null,selection,[projects.get(value.projectId)!.rootPath]);
    },
    async messages(sessionId: string) {
      assertSessionAvailable(sessionId);
      const value = session(sessionId);
      const project = projects.get(value.projectId);
      if (!project) throw new DomainError("NOT_FOUND", "项目不存在", 404, true);
      if (!runtime.readTree) throw new DomainError("SESSION_TREE_READ_FAILED", "原生树读取不可用", 500, true);
      const tree = await runtime.readTree({session:value,workingDirectory:project.rootPath,allowProjectWrite:false,projectSession:true});
      const boundary=runBoundaries.get(sessionId);
      if(boundary&&!boundary.complete)boundary.after=tree.entries.flatMap(item=>{const entry=item.entry as {id?:unknown}|undefined;return typeof entry?.id==='string'?[entry.id]:[];});
      return {...tree,tokenUsage:sessionTokenUsage(tree.entries),latestRunUsage:boundary?latestRunTokenUsage(tree.entries,boundary.before,boundary.after,boundary.complete):null};
    },
    async deleteSession(projectId: string, sessionId: string) {
      const value = session(sessionId);
      if (value.projectId !== projectId) throw new DomainError('NOT_FOUND', '项目会话不存在', 404, true);
      assertImageUnlocked(sessionId);
      return runSessionDeletion(sessionId,async()=>{
        clearTimer(sessionId);
        const control=controls.get(sessionId);
        if(control)control.cancelRequested=true;
        await Promise.allSettled([openings.get(sessionId)]);
        const handle=runtime.getHandle(sessionId);
        if(handle){
          if(runtime.stopForDeletion)await runtime.stopForDeletion(handle);
          else if(control||runtime.isBusy?.(handle))await runtime.interrupt(handle);
        }
        if(control)await control.done;
        await waitForSessionUnlock(sessionId);
        // Open journals finish after the execution layer finishes initialization.
        await Promise.allSettled([...idempotency.values()].filter(record=>record.sessionId===sessionId).map(record=>record.promise));
        await Promise.allSettled([...(steering.get(sessionId)??[])]);
        const settledHandle=runtime.getHandle(sessionId);
        if(settledHandle&&settledHandle!==handle&&runtime.stopForDeletion)await runtime.stopForDeletion(settledHandle);
        if(settledHandle)await runtime.close(settledHandle);
        sessions.delete(projectId, sessionId);
        applicationChanges.removed('projects',projectId,sessionId);
        forgetDeleted(sessionId);
        return { deleted: true, sessionId };
      });
    },
    async close(sessionId: string) {
      if(openings.has(sessionId) || locks.has(sessionId))throw new DomainError("SESSION_BUSY","Session 正在打开、回答或压缩",409,true);
      acquireSession(sessionId);closing.add(sessionId);
      try {
        const handle = runtime.getHandle(sessionId);
        if (handle) await runtime.close(handle);
        events.closeSession(sessionId);
        for(const [key,lease] of leases)if(lease.sessionId===sessionId)leases.delete(key);
        for(const [key,record] of idempotency)if(record.sessionId===sessionId)idempotency.delete(key);
        clearTimer(sessionId);observed.get(sessionId)?.unsubscribe();observed.delete(sessionId);
      } finally {closing.delete(sessionId);releaseSession(sessionId);}
    },
  };
}
