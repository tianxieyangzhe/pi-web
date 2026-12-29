import { connectionRefreshRequired, requireConnectionRefresh } from "./connection-state";
import { trackResourceDeletion } from './application-events';
import { randomUUID } from "./random-uuid";
import type { PiStreamEvent } from "../domain/models";

export type SessionLease = { runMetrics?:import('../../src/domain/session-run-metrics').SessionRunMetrics|null; leaseId: string; status: string; outcome: string | null;activity?:{status?:'ready'|'unavailable';running:boolean;compacting:boolean;steering?:string[];image?:import('../../src/domain/conversation-images').ImageActivity|null} };
async function mutation(base: string, action: string, body?: unknown, keepalive = false) {
  const response = await fetch(`${base}/runtime/${action}`, { method: "POST", cache: "no-store", keepalive, headers: { "content-type": "application/json", "idempotency-key": randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) { const payload = await response.json(); throw new Error(payload.error?.message ?? "会话订阅失败"); }
  return response.status === 204 ? null : (await response.json()).data;
}

const deletions = new Map<string, Promise<boolean>>();
const subscriptions = new Map<string, Set<() => void>>();

export async function deleteSubscribedSession(base:string, remove:()=>Promise<{deleted:boolean}>) {
  const result = remove().then(value => value.deleted);
  trackResourceDeletion(base,result);
  const targets = new Set([base]);
  for (const key of subscriptions.keys()) if (key.startsWith(`${base}/sessions/`)) targets.add(key);
  for (const key of targets) deletions.set(key,result);
  try {
    if (await result) {
      for (const key of targets) subscriptions.get(key)?.forEach(finish => finish());
    }
  } finally {
    for (const key of targets) if(deletions.get(key)===result) deletions.delete(key);
  }
}

/** Browser only responds to server ping; reconnect timers never renew presence. */
export function subscribeSession(base: string, options: { onReady: (lease: SessionLease) => void | Promise<void>; onEvent: (event: PiStreamEvent) => void; onError: (error: Error) => void; onDisconnect?: () => void;onClosed?:()=>void }) {
  let disposed = false, source: EventSource | null = null, lease: SessionLease | null = null;
  let reconnect: ReturnType<typeof setTimeout> | undefined, generation = 0;
  let deleted = false;
  const closeLease = async (id:string) => {
    const pending = deletions.get(base);
    if (pending && await pending.catch(() => false)) return;
    if (!deleted) await mutation(base, 'close', {leaseId:id}, true).catch(() => {});
  };
  const release = () => {
    source?.close(); source = null;
    const old = lease; lease = null;
    if (old && !deleted) void closeLease(old.leaseId);
  };
  const fail = (error: Error, version: number) => {
    if (disposed || version !== generation) return;
    if (document.hidden) { pause(); return; }
    ++generation; release(); options.onDisconnect?.();
    if (!connectionRefreshRequired()) options.onError(error);
    reconnect = setTimeout(() => { void connect(); }, 2000);
  };
  const pause = () => {
    ++generation;
    if (reconnect) { clearTimeout(reconnect); reconnect = undefined; }
    release(); options.onDisconnect?.();
  };
  const finish = () => {
    if (disposed) return;
    deleted = true;
    disposed = true;
    pause();
    options.onClosed?.();
  };
  const lost = async (error:Error, version:number) => {
    const pending = deletions.get(base);
    if (pending && await pending.catch(() => false)) return;
    if (disposed || version !== generation) return;
    if (!document.hidden) requireConnectionRefresh();
    fail(error, version);
  };
  const connect = async () => {
    if (disposed || document.hidden) return;
    const version = ++generation;
    try {
      const opened: SessionLease = await mutation(base, "open");
      if (disposed || version !== generation) { void closeLease(opened.leaseId); return; }
      lease = opened;
      const events = new EventSource(`${base}/events?${new URLSearchParams({ leaseId: opened.leaseId })}`); source = events;
      events.addEventListener("ready", message => {
        if (disposed || version !== generation) return;
        const frame=JSON.parse((message as MessageEvent|undefined)?.data??'{}');
        void Promise.resolve(options.onReady({...opened,status:opened.outcome ? opened.status : frame.activity?.status ?? opened.status,activity:frame.activity??undefined,runMetrics:frame.runMetrics??null})).catch(error => { if (!disposed && version === generation) options.onError(error instanceof Error ? error : new Error("历史同步失败")); });
      });
      events.addEventListener("ping", message => {
        if (disposed || version !== generation) return;
        try { const pong = JSON.parse((message as MessageEvent).data); void mutation(base, "pong", pong).catch(error => lost(error, version)); }
        catch { void lost(new Error("无效的会话心跳"), version); }
      });
      events.onmessage = message => {
        if (disposed || version !== generation) return;
        if (document.hidden) { pause(); return; }
        try {
          const event = JSON.parse(message.data);
          if (event.type === 'session_closed') {
            if (event.payload?.reason === 'deleted') finish();
            else { disposed = true; pause(); options.onClosed?.(); requireConnectionRefresh(); }
            return;
          }
          options.onEvent(event);
        } catch { fail(new Error("无法解析会话事件，请重新同步"), version); }
      };
      events.onerror = () => {
        if (disposed || version !== generation) return;
        events.close();
        void lost(new Error("会话订阅已断开，请刷新页面"), version);
      };
    } catch (error) { fail(error instanceof Error ? error : new Error("无法订阅会话"), version); }
  };
  const visibilityChanged = () => {
    if (disposed) return;
    if (document.hidden) pause();
    else { if (reconnect) { clearTimeout(reconnect); reconnect = undefined; } void connect(); }
  };
  const listeners = subscriptions.get(base) ?? new Set<() => void>();
  subscriptions.set(base, listeners);
  listeners.add(finish);
  document.addEventListener('visibilitychange', visibilityChanged);
  // React can dispose and remount a subscription in the same commit.
  queueMicrotask(() => { if (generation === 0) void connect(); });
  return () => {
    listeners.delete(finish);
    if (!listeners.size) subscriptions.delete(base);
    disposed = true; document.removeEventListener('visibilitychange', visibilityChanged); ++generation; if (reconnect) clearTimeout(reconnect); release(); };
}

export class SessionMessageError extends Error {
  constructor(message:string,readonly code:string|undefined,readonly status:number){super(message);this.name='SessionMessageError';}
}

export async function submitSessionSteer(base:string,leaseId:string,content:string) {
  const response=await fetch(`${base}/steer`, {method:'POST',headers:{'content-type':'application/json',accept:'application/json','idempotency-key':randomUUID(),'x-session-lease-id':leaseId},body:JSON.stringify({content})});
  if(!response.ok){const payload=await response.json();throw new SessionMessageError(payload.error?.message??'纠正提交失败',payload.error?.code,response.status);}
  return (await response.json()).data;
}

export async function submitSessionMessage(base: string, leaseId: string, content: string, references?: import("../../src/domain/message-references").MessageReference[], webSearch?: boolean, toolSearch?: boolean, toolOptions?: import("../../src/domain/tool-options").ToolOptions) {
  const response = await fetch(`${base}/messages`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "idempotency-key": randomUUID(), "x-session-lease-id": leaseId }, body: JSON.stringify({ content, references, webSearch, toolSearch, toolOptions }) });
  if (!response.ok) { const payload = await response.json(); throw new SessionMessageError(payload.error?.message ?? "消息提交失败",payload.error?.code,response.status); }
  return (await response.json()).data;
}
