import { DomainError } from '@/domain/errors';
import {
  canonicalToken, invalidUserInput, userName, userObject, userPassword,
  type AuthCredential, type IdentityView, type User,
} from '@/domain/user';
import type { UserActivities, UserCredentials, UserPasswords, UserRepository } from './ports/users';

type Dependencies = {
  guestMode: boolean; users: UserRepository; passwords: UserPasswords; credentials: UserCredentials | null;
  activities: UserActivities; changed?: () => void; now?: () => number; logoutWaitMs?: number;
  assertDeletionRecoveryReady?: () => void;
};
export type AuthIdentity = { user: User; credential: AuthCredential | null };
export function createUserAuthService(deps: Dependencies) {
  const { users } = deps;
  const logins = new Map<string, AuthCredential>();
  const gates = new Map<string, boolean>();
  const configurationGates = new Set<string>();
  const finishing = new Map<string, Promise<void>>();
  const controls = new Map<string, { done: boolean; userId: string }>();
  const failures = new Map<string, number[]>();
  const now = deps.now ?? Date.now;
  const changed = () => deps.changed?.();
  let initialized = false, initializationFailed = false;
  function unavailable(): never { throw new DomainError('USER_MANAGEMENT_UNAVAILABLE', '用户初始化或下线重置尚未完成', 503, true); }
  function assertReady() {
    users.assertAvailable();
    if (!initialized || initializationFailed) unavailable();
    deps.assertDeletionRecoveryReady?.();
  }
  function authenticated(cookie: string | null): AuthIdentity | null {
    if (!deps.guestMode) return null;
    assertReady();
    const credential = deps.credentials!.decode(cookie);
    if (!credential || gates.has(credential.userId) || configurationGates.has(credential.userId)) return null;
    const registered = logins.get(credential.nonce);
    if (!registered || registered.userId !== credential.userId || registered.revision !== credential.revision || registered.clientId !== credential.clientId) return null;
    const user = users.get(credential.userId);
    if (!user || user.status !== 'enabled' || user.revision !== credential.revision || user.onlineStatus !== 'online') return null;
    return { user, credential };
  }
  function identityView(identity: AuthIdentity | null): IdentityView {
    if (!deps.guestMode) {
      let recoveryReady = true;
      try { deps.assertDeletionRecoveryReady?.(); } catch { recoveryReady = false; }
      return {
        guestMode: false, authenticated: true, user: { id: 'admin', name: 'admin' },
        permissions: { canManageUsers: recoveryReady && initialized && !initializationFailed && users.available(), canConfigureTools: true, decisionRequired: false },
      };
    }
    const admin = identity?.user.name === 'admin';
    return {
      guestMode: true, authenticated: identity !== null,
      user: identity ? { id: identity.user.id, name: identity.user.name } : null,
      permissions: { canManageUsers: !!admin, canConfigureTools: !!admin, decisionRequired: !!identity && !admin },
    };
  }
  function requireAdmin(cookie: string | null) {
    assertReady();
    if (!deps.guestMode) return users.get('admin')!;
    const identity = authenticated(cookie);
    if (!identity) throw new DomainError('UNAUTHENTICATED', '请登录', 401, true);
    if (identity.user.name !== 'admin') throw new DomainError('FORBIDDEN', '仅管理员可执行', 403, false);
    return identity.user;
  }
  function checkRate(key: string) {
    const values = (failures.get(key) ?? []).filter(time => time > now() - 60000);
    if (values.length >= 10) throw new DomainError('AUTH_RATE_LIMITED', '登录失败次数过多，请稍后重试', 429, true);
    if (!failures.has(key) && failures.size >= 10000) {
      for (const [entry, times] of failures) if (times.every(time => time <= now() - 60000)) failures.delete(entry);
      if (failures.size >= 10000) throw new DomainError('AUTH_BUSY', '登录验证繁忙', 503, true);
    }
    failures.set(key, values);
  }
  function failLogin(keys: string[]): never {
    for (const key of keys) failures.set(key, [...(failures.get(key) ?? []), now()].slice(-10));
    throw new DomainError('INVALID_CREDENTIALS', '账号或密码无效', 401, true);
  }
  async function finish(userId: string) {
    const existing = finishing.get(userId);
    if (existing) return existing;
    const work = (async () => {
      // Start cancellation independently of SQL. Promise.all observes both failures,
      // so an IP bookkeeping error cannot skip abort or leave an unhandled stop.
      await Promise.all([
        Promise.resolve().then(() => { if (gates.get(userId)) return deps.activities.stop(userId); }),
        Promise.resolve().then(() => users.transaction(() => users.clearLoginIp(userId))),
      ]);
      users.transaction(() => users.setOffline(userId));
      gates.delete(userId);
      for (const control of controls.values()) if (control.userId === userId) control.done = true;
      changed();
    })();
    finishing.set(userId, work);
    try { await work; } finally { finishing.delete(userId); }
  }
  function beginLogout(userId: string, stopActivities = false) {
    gates.set(userId, stopActivities || gates.get(userId) === true);
    for (const [nonce, login] of logins) if (login.userId === userId) logins.delete(nonce);
    changed();
  }
  async function waitForLogout(userId: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        finish(userId),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DomainError('USER_LOGOUT_PENDING', '登录已撤销，任务仍在收尾', 409, true)), deps.logoutWaitMs ?? 10000); }),
      ]);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'USER_LOGOUT_PENDING') throw error;
      throw new DomainError('USER_LOGOUT_FAILED', '登录已撤销，下线收尾未完成，请核对后重试', 500, true);
    } finally { if (timer) clearTimeout(timer); }
  }
  return {
    initialize() {
      if (initialized || initializationFailed) return;
      try {
        users.assertAvailable();
        if (users.get('admin')?.name !== 'admin') throw new DomainError('SCHEMA_INCOMPATIBLE', '缺少固定管理员记录', 409, true);
        users.resetOnline();
        initialized = true;
      } catch (error) {
        initializationFailed = true;
        if (deps.guestMode) throw error;
        console.error('用户初始化不可用；已禁用用户管理，原管理员业务继续。',
          error instanceof DomainError ? error.code : 'USER_MANAGEMENT_UNAVAILABLE');
      }
    },
    session(cookie: string | null): IdentityView {
      return identityView(deps.guestMode ? authenticated(cookie) : null);
    },
    authenticate(cookie: string | null) {
      if (!deps.guestMode) return null; // Disabled business callers must retain their original path.
      const identity = authenticated(cookie);
      if (!identity) throw new DomainError('UNAUTHENTICATED', '请登录', 401, true);
      return identity;
    },
    requireAdmin,
    isBlocked(userId: string) { return gates.has(userId) || configurationGates.has(userId); },
    blockConfiguration(userId: string) { configurationGates.add(userId); changed(); },
    releaseConfiguration(userId: string) { configurationGates.delete(userId); changed(); },
    async login(input: unknown, cookie: string | null = null, ip: string | null = null) {
      if (!deps.guestMode) throw new DomainError('GUEST_MODE_DISABLED', '访客模式未开启', 409, false);
      assertReady();
      const value = userObject(input, ['name', 'password', 'clientId']);
      const name = userName(value.name, true), password = userPassword(value.password);
      if (name !== 'admin' ? !canonicalToken(value.clientId, 32) : value.clientId !== undefined && !canonicalToken(value.clientId, 32)) {
        return invalidUserInput('clientId缺失或格式无效');
      }
      const keys = [`name:${name}`, ...(ip ? [`ip:${ip}`] : [])];
      keys.forEach(checkRate);
      const before = users.byName(name);
      // All hashing runs outside the synchronous admission section below.
      const valid = name === 'admin' ? password === 'admin' : await deps.passwords.verify(password, before?.passwordHash ?? null);
      if (!before || before.status !== 'enabled' || !valid) return failLogin(keys);
      const user = users.get(before.id);
      if (!user || user.revision !== before.revision || user.passwordHash !== before.passwordHash || user.status !== before.status) {
        throw new DomainError('USER_CONFIGURATION_BUSY', '用户配置已变化，请重新提交', 409, true);
      }
      const current = authenticated(cookie);
      if (current && current.user.id !== user.id) throw new DomainError('AUTH_ACCOUNT_SWITCH_REQUIRED', '请先退出当前账号', 409, true);
      if (gates.has(user.id) || configurationGates.has(user.id)) throw new DomainError('USER_CONFIGURATION_BUSY', '用户正在下线或修改', 409, true);
      let credential: AuthCredential | undefined;
      if (name === 'admin') credential = current?.credential ?? undefined;
      else {
        const online = users.onlineGuest();
        if ([...gates.keys()].some(id => id !== 'admin')) {
          throw new DomainError('GUEST_ALREADY_ONLINE', '原登录正在下线，请稍后重新登录', 409, true);
        }
        if (online) {
          credential = [...logins.values()].find(login => login.userId === user.id && login.revision === user.revision && login.clientId === value.clientId);
          if (online.id !== user.id || !credential) {
            beginLogout(online.id, true);
            await waitForLogout(online.id);
            // Async cancellation may overlap configuration changes or another admission.
            const latest = users.get(user.id);
            if (!latest || latest.status !== user.status || latest.revision !== user.revision || latest.passwordHash !== user.passwordHash || gates.has(user.id) || configurationGates.has(user.id)) {
              throw new DomainError('USER_CONFIGURATION_BUSY', '用户配置已变化，请重新提交', 409, true);
            }
            if (users.onlineGuest() || [...gates.keys()].some(id => id !== 'admin')) {
              throw new DomainError('GUEST_ALREADY_ONLINE', '登录状态已变化，请重新登录', 409, true);
            }
            credential = undefined;
          }
        }
      }
      if (!credential) {
        credential = deps.credentials!.create(user, value.clientId as string | undefined);
        try {
          users.transaction(() => {
            if (name !== 'admin' && users.onlineGuest()) throw new DomainError('GUEST_ALREADY_ONLINE', '当前已有访客在线', 409, true);
            users.setOnline(user.id, user.revision, ip);
          });
        } catch (error) {
          if (error instanceof DomainError) throw error;
          // Never retry a commit. A possibly online row keeps its slot until explicitly cleared.
          try { if (users.get(user.id)?.onlineStatus === 'online') gates.set(user.id, false); }
          catch { gates.set(user.id, false); }
          throw new DomainError('AUTH_LOGIN_FAILED', '登录提交未确认，请由管理员核对', 500, true);
        }
        logins.set(credential.nonce, credential);
        changed();
      }
      return { identity: identityView({ user: users.get(user.id)!, credential }), cookie: deps.credentials!.encode(credential) };
    },
    async logout(cookie: string | null) {
      if (!deps.guestMode) return { loggedOut: true as const };
      assertReady();
      // Decode a revoked cookie too, so a retry may finish its existing logout gate.
      const decoded = deps.credentials!.decode(cookie);
      const identity = authenticated(cookie);
      if (!identity) {
        if (decoded && gates.has(decoded.userId)) await waitForLogout(decoded.userId);
        return { loggedOut: true as const };
      }
      logins.delete(identity.credential!.nonce);
      if (identity.user.name === 'admin' && [...logins.values()].some(login => login.userId === identity.user.id)) return { loggedOut: true as const };
      beginLogout(identity.user.id);
      await waitForLogout(identity.user.id);
      return { loggedOut: true as const };
    },
    async forceLogout(cookie: string | null, userId: string, key: string) {
      if (!deps.guestMode) throw new DomainError('GUEST_MODE_DISABLED', '访客模式未开启', 409, false);
      const admin = requireAdmin(cookie);
      if (!key) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', '缺少Idempotency-Key', 400, true);
      if (key.length > 200 || !/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(key) || key.includes(',')) return invalidUserInput('Idempotency-Key格式无效');
      if (userId === 'admin') throw new DomainError('ADMIN_IMMUTABLE', '管理员不可强制下线', 403, false);
      if (configurationGates.has(userId)) throw new DomainError('USER_CONFIGURATION_BUSY', '用户配置提交待核对', 409, true);
      const scope = JSON.stringify([admin.id, userId, key]);
      let operation = controls.get(scope);
      if (!operation) {
        const user = users.get(userId);
        if (!user) throw new DomainError('NOT_FOUND', '用户不存在', 404, true);
        if (controls.size >= 10000) throw new DomainError('AUTH_BUSY', '控制记录已满，请重启后核对', 503, true);
        operation = { userId, done: user.onlineStatus === 'offline' && !gates.has(userId) };
        controls.set(scope, operation);
        if (!operation.done) beginLogout(userId, true);
      }
      if (!operation.done) await waitForLogout(userId);
      return { userId, onlineStatus: 'offline' as const };
    },
  };
}
