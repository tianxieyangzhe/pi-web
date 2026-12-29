import { imageToolWaiting, isImageTool, type ActiveImage, type ImageActivity, type ImageToolDetails } from '../../../src/domain/conversation-images';
import {subscribeApplicationResource} from '../../api/application-events';
import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeSession, submitSessionMessage, submitSessionSteer, SessionMessageError, type SessionLease } from "../../api/session-events";
import type { PiStreamEvent, SessionTree } from "../../domain/models";
import { sessionContextFilesRequest } from "../../api/session-context-files";
import type { SessionContextFilesView } from "../../../src/application/ports/session-context-files";

import type { SessionRunMetrics } from '../../../src/domain/session-run-metrics';

export type SessionOperationRunner = <T>(work: () => Promise<T>) => Promise<T>;
export type TemporaryNode = { retryOutput?: boolean; key: string; entryId: string | null; afterEntryId?: string | null; beforeEntryId?: string; events: PiStreamEvent[] };
const empty: SessionTree = { entries: [], activeLeafId: null };

// Snapshots are JSON. Compare strings directly so image data never needs re-encoding.
function sameSnapshot(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameSnapshot(value, b[i]));
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) &&
    sameSnapshot((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

function reconcileTree(previous: SessionTree, snapshot: SessionTree): SessionTree {
  if (!previous.entries.length) return snapshot;
  const { entries, ...metadata } = snapshot;
  const { entries: oldEntries, ...oldMetadata } = previous;
  let changed = entries.length !== oldEntries.length;
  const merged = entries.map((item, index) => {
    const old = oldEntries[index];
    if (old?.entry.id === item.entry.id && sameSnapshot(old, item)) return old;
    changed = true;
    return item;
  });
  if (!changed && sameSnapshot(oldMetadata, metadata)) return previous;
  return { ...metadata, entries: changed ? merged : oldEntries };
}
export function useSessionTree(base: string | null, read: () => Promise<SessionTree>, changed?: () => Promise<void>) {
  const [tree, setTree] = useState<SessionTree>(empty), [temporary, setTemporary] = useState<TemporaryNode[]>([]);
  const [imageActivity, setImageActivity] = useState<ImageActivity | null>(null);
  const [ready, setReady] = useState(false), [running, setRunning] = useState(false), [error, setError] = useState("");
  const [connection,setConnection]=useState<'open'|'closed'>('closed'),[compacting,setCompacting]=useState(false),[eventRevision,setEventRevision]=useState(0),[closed,setClosed]=useState(false);
  const [assistantRevision,setAssistantRevision]=useState(0);
  const [modelRevision, setModelRevision] = useState(0);
  const [contextRevision, setContextRevision] = useState(0);
  const [modelSearch,setModelSearch]=useState<import("../../../src/domain/models").ModelSearchEvent[]>([]);
  const [steeringQueue,setSteeringQueue]=useState<string[]>([]);
  const [runMetrics,setRunMetrics]=useState<SessionRunMetrics|null>(null);
  const metricsRequest=useRef<string|null>(null);
  const [contextFiles,setContextFiles]=useState<SessionContextFilesView>({files:[],writeETag:""});
  const [contextReady,setContextReady]=useState(false);
  const [settledBase,setSettledBase]=useState<string|null>(null);
  const contextRef=useRef(contextFiles);contextRef.current=contextFiles;
  const contextMutation=useRef(false);
  const [pendingText, setPendingText] = useState(""), [retry, setRetry] = useState(0);
  const lease = useRef<SessionLease | null>(null), readRef = useRef(read), changedRef = useRef(changed);
  const refreshRef = useRef<() => Promise<void>>(async () => {}), currentBase = useRef(base);
  readRef.current = read; changedRef.current = changed; currentBase.current = base;
  const operation = useRef<{base:string;token:symbol}|null>(null);
  const [pendingOperation,setPendingOperation] = useState<typeof operation.current>(null);
  const operationPending = pendingOperation !== null && pendingOperation.base === base;
  const runOperation:SessionOperationRunner = useCallback(async <T>(work:()=>Promise<T>):Promise<T> => {
    if(!base || currentBase.current!==base)throw new Error('请先选择会话');
    if(operation.current?.base===base)throw new Error('会话操作正在提交，请稍后重试');
    const request={base,token:Symbol()};operation.current=request;setPendingOperation(request);
    try{return await work();}
    finally{if(operation.current===request){operation.current=null;if(currentBase.current===base){setPendingOperation(null);setEventRevision(n=>n+1);}}}
  },[base]);
  useEffect(()=>{setTree(empty);setTemporary([]);setClosed(false);setContextFiles({files:[],writeETag:''});setContextReady(false);},[base]);
  useEffect(() => {
    setSettledBase(null);setContextReady(false);setModelSearch([]);setImageActivity(null);
    setRunMetrics(null);metricsRequest.current=null;
    setTemporary([]); setSteeringQueue([]); setPendingText(""); setReady(false); setRunning(false); setError(""); lease.current = null;
    setConnection('closed');setCompacting(false);
    if (!base||closed) return;
    let disposed = false, sync: Promise<void> | null = null, again = false;
    const seen = new Map<string, number>();
    let releaseSnapshots:(()=>void)|undefined;
    let treeReady=false,filesReady=false,snapshotError='';
    const persistedIds=new Set<string>();
    let lastEntryId:string|null=null, timelineAnchor:string|null=null;
    const links=new Map<string,string>();
    const receivedNodes=new Set<string>();
    let latestAssistant:string|undefined, searchKey:string|undefined, searchTarget:string|undefined;
    // A retry can start another Pi agent run within the same user request.
    let activeRetry: { key: string; runId: string; waiting: boolean } | undefined;
    const updateReady=()=>{if(disposed)return;if((treeReady&&filesReady)||snapshotError)setSettledBase(base);setContextReady(treeReady&&filesReady);if(treeReady&&filesReady&&snapshotError){const previous=snapshotError;snapshotError='';setError(current=>current===previous?'':current);}};
    const applyTree=(snapshot:SessionTree)=>{
      if(disposed)return;
      persistedIds.clear();for(const item of snapshot.entries)persistedIds.add(item.entry.id);
      lastEntryId=snapshot.entries.at(-1)?.entry.id??null;
      setTree(previous=>reconcileTree(previous,snapshot));treeReady=true;updateReady();
      setTemporary(items=>items.some(item=>item.entryId&&persistedIds.has(item.entryId))
        ? items.filter(item=>!item.entryId||!persistedIds.has(item.entryId)) : items);
    };
    const applyFiles=(files:SessionContextFilesView)=>{if(disposed)return;contextRef.current=files;setContextFiles(files);filesReady=true;updateReady();};
    const subscribeSnapshots=()=>{
      releaseSnapshots?.();treeReady=false;filesReady=false;updateReady();
      const releaseTree=subscribeApplicationResource<SessionTree>(`${base}/messages`,applyTree,message=>{treeReady=false;snapshotError=message;updateReady();if(!disposed)setError(message);});
      const releaseFiles=subscribeApplicationResource<SessionContextFilesView>(`${base}/context-files`,applyFiles,message=>{filesReady=false;snapshotError=message;updateReady();if(!disposed)setError(message);});
      releaseSnapshots=()=>{releaseTree();releaseFiles();};
    };
    const refresh = (): Promise<void> => {
      if (disposed) return Promise.resolve();
      if (sync) { again = true; return sync; }
      sync = (async () => {
        do {
          again = false;
          try {
            const [snapshot,files] = await Promise.all([readRef.current(),sessionContextFilesRequest(base)]);
            if (disposed) return;
            applyFiles(files);applyTree(snapshot);
            await changedRef.current?.();
          } catch (cause) { if (!disposed) {setContextReady(false);setError(cause instanceof Error ? cause.message : "无法同步 Pi 历史或参考文件");} }
        } while (again && !disposed);
      })().finally(() => { sync = null; });
      return sync;
    };
    refreshRef.current = refresh;
    const receive = (event: PiStreamEvent) => {
      if (disposed || !event || event.sessionId !== base.split("/").at(-1)) return;
      if (event.runId && event.sequence !== null) {
        if (event.sequence <= (seen.get(event.runId) ?? 0)) return;
        seen.set(event.runId, event.sequence);
      }
      if (event.type === 'tool_execution_start') {
        const { toolCallId, toolName, args } = event.payload as { toolCallId: string; toolName: string; args?: unknown };
        if (isImageTool(toolName)) {
          const activity: ActiveImage = { toolCallId, toolName, details: imageToolWaiting(args, Date.now()) };
          setImageActivity(current => current?.active.some(item => item.toolCallId === toolCallId)
            ? current : { active: [...(current?.active ?? []), activity] });
        }
      }
      if (event.type === 'tool_execution_update') {
        const { toolCallId, toolName, partialResult } = event.payload as { toolCallId: string; toolName: string; partialResult?: { details?: ImageToolDetails } };
        const details = partialResult?.details;
        if (isImageTool(toolName) && details?.kind === 'conversation-image') {
          const activity: ActiveImage = { toolCallId, toolName, details };
          setImageActivity(current => ({ active: [...(current?.active ?? []).filter(item => item.toolCallId !== toolCallId), activity] }));
        }
      }
      if (event.type === 'tool_execution_end') {
        const { toolCallId, toolName } = event.payload as { toolCallId: string; toolName: string };
        if (isImageTool(toolName)) setImageActivity(current => current && ({ active: current.active.filter(item => item.toolCallId !== toolCallId) }));
      }
      if (['complete', 'error'].includes(event.type) || (event.type === 'session_state' && (event.payload as { state?: string }).state === 'idle')) setImageActivity(null);
      if(event.type==='model_search')setModelSearch(items=>[...items,event.payload as import('../../../src/domain/models').ModelSearchEvent]);
      if (event.type === 'run_started' || event.type === 'agent_settled' || event.type === 'complete' || event.type === 'error') activeRetry = undefined;
      if (activeRetry && event.type === 'agent_start' && event.runId) activeRetry.runId = event.runId;
      if (event.runId && (event.type === 'auto_retry_start' || event.type === 'auto_retry_end')) {
        const start = event.type === 'auto_retry_start';
        const key = activeRetry?.runId === event.runId ? activeRetry.key : `retry:${event.runId}:${event.sequence}`;
        const failed = latestAssistant && (links.get(latestAssistant) ?? latestAssistant);
        activeRetry = start ? { key, runId: event.runId, waiting: true } : undefined;
        setTemporary(items => items.some(item => item.key === key)
          ? items.map(item => item.key === key ? { ...item, retryOutput: false, events: [...item.events, event] } : item)
          : [...items, { key, entryId: null, afterEntryId: start ? failed : undefined, events: [event] }]);
        return;
      }
      if (activeRetry?.waiting && event.runId === activeRetry.runId && event.type === 'message_update') {
        const update = (event.payload as { assistantMessageEvent?: { delta?: unknown; type?: string } })?.assistantMessageEvent;
        if ((typeof update?.delta === 'string' && update.delta.length > 0) || update?.type === 'toolcall_start') {
          const key = activeRetry.key;
          activeRetry.waiting = false;
          setTemporary(items => items.map(item => item.key === key ? { ...item, retryOutput: true } : item));
        }
      }
      if(event.type==='run_started'){latestAssistant=undefined;searchKey=undefined;searchTarget=undefined;timelineAnchor=lastEntryId;setModelSearch([]);setTemporary(items=>items.filter(item=>!item.key.startsWith('search:')).map(item=>({...item,events:item.events.filter(event=>event.type!=='auto_retry_start'&&event.type!=='auto_retry_end')})).filter(item=>item.events.length>0));const start=event.payload as {requestId:string;startedAt:string};metricsRequest.current=start.requestId;setRunMetrics({...start,durationMs:0,input:null,output:null,cacheRead:null,cacheWrite:null,totalTokens:null,complete:false});return;}
      if(event.type==='run_metrics'||event.type==='run_progress'){const metrics=event.payload as SessionRunMetrics;if(metricsRequest.current===metrics.requestId)setRunMetrics(metrics);return;}
      if(event.type==='queue_update'){const payload=event.payload as {steering?:string[]};setSteeringQueue(payload.steering??[]);return;}
      if(event.type==='steering_cleared'){setSteeringQueue([]);setError('运行已结束，未消费的纠正已清除；如仍需要，请重新发送。');return;}
      if (event.type === 'model_changed' || event.type === 'thinking_level_changed') {
        setModelRevision(n => n + 1);
        setEventRevision(n => n + 1);
        if (event.type === 'model_changed' && lease.current?.status === 'unavailable') {
          lease.current = { ...lease.current, status: 'ready', outcome: null };
          setReady(true);
          setError('');
        }
        return;
      }
      // Reconnect replays links before the fresh snapshot. Keep new links even if their rows are still pending.
      if (event.type === 'entry_link' && event.temporaryId && event.entryId &&
          links.get(`native:${event.temporaryId}`) === event.entryId) return;
      if (event.type === 'session_state' || event.type === 'error' || event.type === 'entry_link') {
        setContextRevision(n => n + 1);
      }
      if(event.type==='context_changed'){setCompacting(false);setEventRevision(n=>n+1);setAssistantRevision(n=>n+1);return;}
      if(event.type==='compaction_start'){setCompacting(true);setEventRevision(n=>n+1);return;}
      if(event.type==='compaction_end'){setCompacting(false);setEventRevision(n=>n+1);return;}
      if (event.type === "error") { setError((event.payload as { message?: string }).message ?? "会话执行失败"); setRunning(false); setSteeringQueue([]); return; }
      if (event.type === "session_state") { const state = (event.payload as { state?: string }).state; const active=["starting", "running", "interrupting"].includes(state ?? "");setRunning(active);return; }
      if (event.type === "agent_start") { setRunning(true); return; }
      if (["complete", "agent_settled"].includes(event.type)) { setRunning(false);setSteeringQueue([]);setEventRevision(n=>n+1); return; }
      if (event.type === "project_call") { void changedRef.current?.().catch(cause => { if (!disposed) setError(cause instanceof Error ? cause.message : "无法同步项目调用"); }); return; }
      if (event.type === "entry_link" && event.temporaryId && event.entryId) {
        const key = `native:${event.temporaryId}`;
        links.set(key,event.entryId);
        if(timelineAnchor===key)timelineAnchor=event.entryId;
        setTemporary(items => {
          if (!items.some(item => item.key === key || item.afterEntryId === key || item.beforeEntryId === key)) return items;
          return items.map(item => ({...item,...(item.key===key?{entryId:event.entryId}:{}),...(item.afterEntryId===key?{afterEntryId:event.entryId}:{}),...(item.beforeEntryId===key?{beforeEntryId:event.entryId!}:{})})).filter(item=>!item.entryId||!persistedIds.has(item.entryId));
        });
        return;
      }
      if (event.type === "entry_appended") {
        // Older servers only include the persisted identity in the native payload.
        const entryId = event.entryId ?? (event.payload as { entry?: { id?: unknown } } | null)?.entry?.id;
        if (typeof entryId === "string" && entryId.length > 0) {
          setEventRevision(n => n + 1);
          return;
        }
      }
      if (["message_delta", "activity", "response_reset", "project_changes", "agent_end", "turn_start", "turn_end"].includes(event.type)) return;
      if (event.type === "message_start" && (event.payload as { message?: { role?: string } }).message?.role === "user") setPendingText("");
      const nativeContent=event.type.startsWith('message_')||event.type.startsWith('tool_execution_');
      const key = event.type==='model_search'?`search:${event.runId}`:nativeContent&&event.temporaryId?`native:${event.temporaryId}`:`${event.runId}:event-${event.sequence}`;
      if(nativeContent&&(event.payload as {message?:{role?:string}})?.message?.role==='assistant'){
        latestAssistant=links.get(key)??key;
        if(searchKey&&!searchTarget){searchTarget=latestAssistant;const target=searchTarget, pendingSearchKey=searchKey;setTemporary(items=>items.map(item=>item.key===pendingSearchKey?{...item,beforeEntryId:target}:item));}
      }
      if(event.type==='model_search'&&!searchKey){searchKey=key;searchTarget=latestAssistant?links.get(latestAssistant)??latestAssistant:undefined;}
      const beforeEntryId=event.type==='model_search'?searchTarget:undefined;
      const anchor=timelineAnchor??lastEntryId;
      const linked=links.get(key)??null;
      if(!receivedNodes.has(key)){
        receivedNodes.add(key);
        if(!linked||!persistedIds.has(linked))timelineAnchor=linked??key;
      }
      setTemporary(items => {
        const index = items.findIndex(item => item.key === key);
        if(linked&&persistedIds.has(linked))return items;
        return index < 0 ? [...items, { key, entryId: linked, afterEntryId:anchor===key?lastEntryId:anchor, beforeEntryId, events: [event] }] : items.map((item, i) => i === index ? { ...item, events: [...item.events, event] } : item);
      });
    };
    const disconnect = subscribeSession(base, {
      onReady: async opened => { if (disposed) return; lease.current = opened;metricsRequest.current=opened.runMetrics?.requestId??null;setRunMetrics(opened.runMetrics??null); setConnection('open');setImageActivity(opened.activity?.image??null);setReady(opened.status !== "unavailable"); setRunning(opened.activity?.running??opened.status === "running");setCompacting(opened.activity?.compacting??false);setSteeringQueue(opened.activity?.steering??[]);setEventRevision(n=>n+1); setError(opened.outcome === "REQUEST_UNKNOWN" ? "此前请求结果待核对。请打开检查面板核对 Pi 历史；确认后可解除阻塞。" : ""); subscribeSnapshots(); },
      onEvent: receive,
      onError: cause => { if (!disposed) {setSettledBase(base);setError(cause.message);} },
      onDisconnect: () => {
        activeRetry = undefined;
        setTemporary(items => items.some(item => item.key.startsWith('retry:'))
          ? items.filter(item => !item.key.startsWith('retry:')) : items);
        releaseSnapshots?.();
        releaseSnapshots = undefined;
        if (disposed) return;
        treeReady = false;
        filesReady = false;
        updateReady();
        lease.current = null;
        setConnection('closed');setImageActivity(null);setModelSearch([]);
        setReady(false);
        setRunning(false);
        setCompacting(false);
        setSteeringQueue([]);
        metricsRequest.current = null;
        setRunMetrics(null);
      },
      onClosed:()=>{if(!disposed)setClosed(true);},
    });
    return () => { disposed = true;releaseSnapshots?.(); disconnect(); lease.current = null; refreshRef.current = async () => {}; };
  }, [base, retry,closed]);
  const send = useCallback(async (content: string, references?: import("../../../src/domain/message-references").MessageReference[], webSearch?: boolean, toolSearch?: boolean, tools?: import("../../../src/domain/tool-options").ToolOptions) => {
    const opened = lease.current, selected = currentBase.current;
    if (!base || base !== selected || !opened || !contextReady || contextMutation.current) throw new Error("请先连接会话并等待参考文件加载或保存完成");
    if(running&&references?.length)throw new Error('运行中仅支持文字纠正，请移除附件后发送');
    if(!running){setPendingText(content);setRunMetrics(null);metricsRequest.current=null;}setError('');
    try {
      if(running)await submitSessionSteer(base,opened.leaseId,content);
      else await submitSessionMessage(base, opened.leaseId, content, references, webSearch, toolSearch, tools);
    }
    catch (cause) {
      if (currentBase.current === selected) {
        setPendingText("");
        if(cause instanceof SessionMessageError && ['RUNTIME_NOT_OPEN','RUNTIME_LEASE_EXPIRED'].includes(cause.code??'') && lease.current?.leaseId===opened.leaseId){
          lease.current=null;setReady(false);setConnection('closed');setError('会话连接已失效，正在重新连接；输入和文件已保留，请连接恢复后重新发送。');setRetry(n=>n+1);
        }
      }
      throw cause;
    }
  }, [base,running,contextReady]);
  async function changeContextFiles(method:'POST'|'DELETE',value:import('../../../src/domain/message-references').MessageReference[]|string) {
    const selected=base,opened=lease.current;
    if(!selected||selected!==currentBase.current||!opened||!contextReady)throw new Error('请先连接并加载参考文件');
    if(contextMutation.current)throw new Error('参考文件正在保存，请稍后重试');
    if(running||compacting)throw new Error('会话正在回答或压缩，暂不能修改参考文件');
    return runOperation(async()=>{
    contextMutation.current=true;
    try{
      const result=await sessionContextFilesRequest(selected,method,{lease:opened.leaseId,etag:contextRef.current.writeETag,...(method==='POST'?{references:value as import('../../../src/domain/message-references').MessageReference[]}:{id:value as string})});
      if(currentBase.current===selected){contextRef.current=result;setContextFiles(result);}
    }catch(error){
      if(currentBase.current===selected){
        try{const result=await sessionContextFilesRequest(selected);if(currentBase.current===selected){contextRef.current=result;setContextFiles(result);}}catch{setContextReady(false);}
      }
      throw error;
    }finally{contextMutation.current=false;}
    });
  }
  const modelApplied = useCallback(async () => {
    if (!base || currentBase.current !== base || !lease.current) return;
    // PUT model already restored this lease; retain its subscription and refresh the projection.
    lease.current = { ...lease.current, status: "ready", outcome: null };
    setReady(true);setError("");setEventRevision(n => n + 1);
  }, [base]);
  const updateCompacting=useCallback((busy:boolean)=>{if(currentBase.current===base)setCompacting(busy);},[base]);
  return { initialLoadSettled:!!base&&(settledBase===base||closed), imageActivity, operationPending, runOperation, setCompacting:updateCompacting, assistantRevision, modelRevision, contextRevision: contextRevision + eventRevision, modelSearch, modelApplied, tree, temporary, steeringQueue, runMetrics, contextFiles:contextFiles.files, addContextFiles:(items:import('../../../src/domain/message-references').MessageReference[])=>changeContextFiles('POST',items),removeContextFile:(id:string)=>changeContextFiles('DELETE',id),ready:ready&&contextReady,connection,compacting,eventRevision,close:()=>setClosed(true), leaseId: lease.current?.leaseId ?? null, running, setRunning, pendingText, error, setError, send, refresh: useCallback(() => refreshRef.current(), []), retryOpen: () => {setClosed(false);setRetry(n => n + 1);} };
}
