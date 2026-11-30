import { currentIdentity } from './user-actor';
import { createdSessionId as sessionId, operationIdentity as operationId } from '@/domain/project-operations';
import type { SessionOperation } from '@/domain/session-tools';
export function guestSessionUserId() {
  const identity = currentIdentity();
  return identity && identity.user.name !== 'admin' ? identity.user.id : undefined;
}
export const createdSessionId = (projectId: string, key: string, sourceId?: string) => sessionId(projectId, key, sourceId, guestSessionUserId());
export const operationIdentity = (projectId: string, id: string, operation: SessionOperation, key: string) => operationId(projectId, id, operation, key, guestSessionUserId());
