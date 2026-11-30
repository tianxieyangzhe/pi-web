import { randomUUID } from './random-uuid';
import type { UserView } from '../../src/domain/user';
import type { ToolCatalog } from '../../src/domain/tool-options';

export async function userRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? '访客操作失败');
  return body.data as T;
}
export type PendingUserDeletion = { userId: string; name: string; revision: number };
const pendingControls = new Map<string, string>();
export const usersApi = {
  list: () => userRequest<{ items: UserView[]; pendingDeletions?: PendingUserDeletion[] }>('/api/users'),
  tools: () => userRequest<ToolCatalog>('/api/tools?audience=guest'),
  save: (target: UserView | null, body: Record<string, unknown>) => userRequest<UserView>(target ? `/api/users/${encodeURIComponent(target.id)}` : '/api/users', {
    method: target ? 'PUT' : 'POST', headers: { 'content-type': 'application/json', ...(target ? { 'if-match': `"user:${target.id}:${target.revision}"` } : {}) }, body: JSON.stringify(body),
  }),
  remove: (target: { id: string; revision: number }) => userRequest<{ deleted: true; userId: string }>(`/api/users/${encodeURIComponent(target.id)}`, {
    method: 'DELETE', headers: { 'if-match': `"user:${target.id}:${target.revision}"` },
  }),
  pendingLogout: (id: string) => pendingControls.has(id),
  async forceLogout(id: string) {
    const key = pendingControls.get(id) ?? randomUUID();
    pendingControls.set(id, key);
    await userRequest(`/api/users/${encodeURIComponent(id)}/force-logout`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: '{}',
    });
    pendingControls.delete(id);
  },
};
