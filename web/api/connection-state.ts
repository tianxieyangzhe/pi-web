// A disconnect invalidates this page until a full reload. Reconnection must not
// silently make stale forms actionable again. Nothing is stored across reloads.
let refreshRequired = false;
const listeners = new Set<() => void>();
export function requireConnectionRefresh() {
  if (refreshRequired) return;
  refreshRequired = true;
  for (const listener of listeners) listener();
}
export function connectionRefreshRequired() { return refreshRequired; }
export function subscribeConnectionRefresh(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
