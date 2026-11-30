import { AsyncLocalStorage } from 'node:async_hooks';
import { DomainError } from '@/domain/errors';
import type { ToolOptions } from '@/domain/tool-options';
import type { AuthIdentity } from '@/application/user-auth-service';
import { getUserAuth } from '@/bootstrap/users.server';
import { getUserSettings } from '@/infrastructure/auth/user-settings.server';
import { readUserCookie } from '@/infrastructure/auth/user-credentials.server';
import { assertSameOrigin } from '@/infrastructure/auth/request-origin.server';

// Instrumentation and Route bundles can load separate copies of this module,
// while their application services survive in global caches. Share the context
// handles across copies, but keep each caller's identity in its own async scope.
const state = globalThis as typeof globalThis & {
  __userActorContextV1?: { actors: AsyncLocalStorage<AuthIdentity>; enforcement: AsyncLocalStorage<true> };
};
const { actors, enforcement } = state.__userActorContextV1 ??= {
  actors: new AsyncLocalStorage<AuthIdentity>(), enforcement: new AsyncLocalStorage<true>(),
};
export const userAuthorizationVersion = 2;
export function guardUserService<T extends { userAuthorizationVersion?: number }>(service: T): T {
  return new Proxy(service, {
    get(target, key, receiver) {
      if (guestModeEnabled() && target.userAuthorizationVersion !== userAuthorizationVersion) {
        throw new DomainError('SERVICE_RESTART_REQUIRED', '服务仍缓存旧的访客授权上下文，请重启应用后重新登录', 503, true);
      }
      return Reflect.get(target, key, receiver);
    },
  });
}

export function guestModeEnabled() {
  return getUserSettings().guestMode;
}
export function currentIdentity(): AuthIdentity | null {
  if (!guestModeEnabled() || !enforcement.getStore()) return null;
  const identity = actors.getStore();
  if (!identity) throw new DomainError('UNAUTHENTICATED', '请登录', 401, true);
  return identity;
}
export function bindIdentity<T>(identity: AuthIdentity | null, action: () => T): T {
  return identity ? enforcement.run(true, () => actors.run(identity, action)) : action();
}
export function withUserRequest<T>(request: Request, action: () => T): T {
  if (!guestModeEnabled()) return action();
  if (request.method !== 'GET' && request.method !== 'HEAD') assertSameOrigin(request);
  const identity = getUserAuth().authenticate(readUserCookie(request.headers.get('cookie')));
  if (!identity) throw new DomainError('UNAUTHENTICATED', '请登录', 401, true);
  return enforcement.run(true, () => actors.run(identity, action));
}
export function assertAdminActor() {
  const identity = currentIdentity();
  if (identity && identity.user.name !== 'admin') throw new DomainError('FORBIDDEN', '仅管理员可执行', 403, false);
}
export function assertVisibleProject(id: string) {
  const identity = currentIdentity();
  if (!identity || identity.user.name === 'admin') return;
  if (!identity.user.projectIds.includes(id)) throw new DomainError('NOT_FOUND', '项目不存在', 404, true);
}
export function assertVisibleWorkspace(id: string) {
  const identity = currentIdentity();
  if (!identity || identity.user.name === 'admin') return;
  if (!identity.user.workspaceIds.includes(id)) throw new DomainError('NOT_FOUND', '工作区不存在', 404, true);
}
export function grantedIds(kind: 'project' | 'workspace'): string[] | null {
  const identity = currentIdentity();
  if (!identity || identity.user.name === 'admin') return null;
  return kind === 'project' ? identity.user.projectIds : identity.user.workspaceIds;
}
export function guestFixedTools(body: Record<string, unknown>): ToolOptions | undefined {
  const identity = currentIdentity();
  if (!identity || identity.user.name === 'admin') return undefined;
  if ('toolOptions' in body || 'toolSearch' in body) throw new DomainError('FORBIDDEN', '访客不能提交工具选择', 403, false);
  return { enabledTools: [...identity.user.allowedTools], decisionEnabled: true };
}
export type { AuthIdentity };
