import { requireConnectionRefresh } from './connection-state';

type Listener = { data: (value: unknown) => void; error: (message: string) => void };
const resources = new Map<string, Set<Listener>>();
const latest = new Map<string, unknown>();
let source: EventSource | null = null, scheduled: ReturnType<typeof setTimeout> | undefined, connectedKey = '', needsSnapshot = false;

function removeResource(resource:string) {
  latest.delete(resource);
  if (!resources.delete(resource)) return;
  if (!resources.size) document.removeEventListener('visibilitychange',visibilityChanged);
  scheduleConnection();
}

const pendingDeletes=new Map<string,Promise<boolean>>();
export function trackResourceDeletion(base:string,result:Promise<boolean>) {
  pendingDeletes.set(base,result);
  const clear=()=>{if(pendingDeletes.get(base)===result)pendingDeletes.delete(base);};
  void result.then(deleted=>{
    if(deleted)for(const resource of resources.keys())if(resource.startsWith(`${base}/`))removeResource(resource);
    clear();
  },clear);
}

function visibilityChanged() {
  if (document.hidden) {
    if (scheduled) { clearTimeout(scheduled); scheduled = undefined; }
    source?.close(); source = null; connectedKey = ''; latest.clear(); needsSnapshot = true;
  } else scheduleConnection(true);
}

/** One multiplexed connection per page, including React Strict Mode's effect replay. */
function scheduleConnection(refresh = false) {
  needsSnapshot ||= refresh;
  if (scheduled) clearTimeout(scheduled);
  scheduled = setTimeout(() => {
    scheduled = undefined;
    for(const key of latest.keys())if(!resources.has(key))latest.delete(key);
    const key=JSON.stringify([...resources.keys()].sort());
    if(!needsSnapshot&&source&&connectedKey===key&&source.readyState!==2)return;
    needsSnapshot=false;
    source?.close(); source = null;connectedKey=key;
    if (!resources.size || document.hidden) return;
    const connection = new EventSource(`/api/events?${new URLSearchParams({ resources: key })}`);
    source = connection;
    connection.addEventListener('snapshot', message => {
      if (source !== connection) return;
      try {
        const frame = JSON.parse((message as MessageEvent).data) as {resource:string;data:unknown};
        if (!resources.has(frame.resource)) return;
        latest.set(frame.resource,frame.data);
        for (const listener of resources.get(frame.resource) ?? []) listener.data(frame.data);
      } catch { for (const listeners of resources.values()) for (const listener of listeners) listener.error('无法解析服务端推送'); }
    });
    connection.addEventListener('resource_removed', message => {
      if (source !== connection) return;
      const {resource}=JSON.parse((message as MessageEvent).data);
      removeResource(resource);
    });
    connection.addEventListener('resource_error', async message => {
      if (source !== connection) return;
      try {
        const frame = JSON.parse((message as MessageEvent).data);
        const listeners=resources.get(frame.resource);
        if(!listeners)return;
        const pending=[...pendingDeletes].find(([base])=>frame.resource.startsWith(`${base}/`));
        if(pending && await pending[1].catch(()=>false))return;
        if(source!==connection||resources.get(frame.resource)!==listeners)return;
        latest.delete(frame.resource);
        for(const listener of listeners)listener.error(frame.error?.message ?? '无法同步资源');
      }
      catch { /* Connection errors are reported separately. */ }
    });
    connection.onerror = () => {
      if (source !== connection || connectedKey !== JSON.stringify([...resources.keys()].sort())) return;
      if (document.hidden) { visibilityChanged(); return; }
      requireConnectionRefresh();
      latest.clear();
      // The refresh gate presents this disconnect. Resource errors are handled separately.
    };
  }, 0);
}
export function subscribeApplicationResource<T>(resource: string, onData: (value: T) => void, onError: (message: string) => void) {
  const listener: Listener = { data: value => onData(value as T), error: onError };
  let listeners = resources.get(resource);
  if (!listeners) {
    if (!resources.size) document.addEventListener('visibilitychange', visibilityChanged);
    listeners = new Set(); resources.set(resource, listeners); scheduleConnection(!latest.has(resource));
  }
  listeners.add(listener);
  if(latest.has(resource))listener.data(latest.get(resource));
  return () => {
    const current = resources.get(resource); current?.delete(listener);
    if (current?.size === 0) {
      resources.delete(resource);
      if (!resources.size) document.removeEventListener('visibilitychange', visibilityChanged);
      scheduleConnection();
    }
  };
}
