import 'server-only';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { homedir } from 'node:os';
import { applicationChanges } from '@/application/application-changes';
import { createUserManagementService, userManagementPasswordPolicy, userManagementDeletePolicy } from '@/application/user-management-service';
import { recoverUserDeletions } from '@/application/user-deletion-service';
import { createUserDeletionStore } from '@/infrastructure/auth/user-deletion-store.server';
import { createUserDirectories } from '@/infrastructure/auth/user-directories.server';
import { createUserScopeValidator } from '@/infrastructure/auth/user-resource-scope.server';
import { applicationConfigRoot } from '@/infrastructure/application-config-root';
import { createUserAuthService } from '@/application/user-auth-service';
import { DomainError } from '@/domain/errors';
import { database, userSchemaCompatible } from '@/infrastructure/database/database.server';
import { createUserRepository } from '@/infrastructure/database/user-repository';
import { getUserSettings } from '@/infrastructure/auth/user-settings.server';
import { createUserCredentials } from '@/infrastructure/auth/user-credentials.server';
import { userPasswords } from '@/infrastructure/auth/user-passwords.server';
import { userActivities } from '@/infrastructure/auth/user-activities.server';

function create() {
  const settings = getUserSettings();
  const users = createUserRepository(database, () => userSchemaCompatible);
  let recoveryReady = false;
  const service = createUserAuthService({
    guestMode: settings.guestMode,
    users,
    assertDeletionRecoveryReady() { if (!recoveryReady) throw new DomainError('USER_DELETE_UNKNOWN', '访客删除恢复尚未完成，已暂停认证和用户管理', 503, true); },
    passwords: userPasswords,
    credentials: settings.guestMode ? createUserCredentials(randomBytes(32)) : null,
    activities: userActivities,
    changed: () => applicationChanges.publish({ topic: 'users' }),
  });
  service.initialize();
  try {
    if (users.available()) recoverUserDeletions(users, createUserDeletionStore(applicationConfigRoot));
    recoveryReady = true;
  } catch (error) {
    if (settings.guestMode) throw error;
    console.error('访客删除恢复不可用，已暂停用户管理；原管理员业务继续。', error instanceof DomainError ? error.code : 'USER_DELETE_UNKNOWN');
  }
  return service;
}
function createManagement() {
  const users = createUserRepository(database, () => userSchemaCompatible);
  const settings = getUserSettings();
  const agentRoot = path.join(homedir(), '.pi', 'agent');
  return createUserManagementService({
    users, auth: getUserAuth(), passwords: userPasswords, guestMode: settings.guestMode,
    createDirectory: name => createUserDirectories(applicationConfigRoot).create(name),
    deletions: createUserDeletionStore(applicationConfigRoot),
    hasActivities: id => userActivities.has(id),
    validateScope: createUserScopeValidator(database, [
      path.join(applicationConfigRoot, 'users'), path.join(process.cwd(), '.data'),
      path.join(applicationConfigRoot, 'agents'), agentRoot,
      path.join(applicationConfigRoot, 'settings.json'), path.join(applicationConfigRoot, 'models.json'),
      path.join(applicationConfigRoot, 'auth.json'),
    ]),
    changed: () => applicationChanges.publish({ topic: 'users' }),
    validateTools(tools) {
      const adapted = new Set(['read', 'edit', 'write', 'docx_tool', 'xlsx_tool', 'pdf_tool', 'bash']);
      if (tools.some(tool => !adapted.has(tool))) throw new DomainError('FORBIDDEN', '该工具尚未完成访客受控适配', 403, false);
    },
  });
}
const state = globalThis as typeof globalThis & {
  __userAuthFoundationV1?: ReturnType<typeof create>;
  __userManagementFoundationV1?: ReturnType<typeof createManagement>;
};
export function getUserAuth() { return state.__userAuthFoundationV1 ??= create(); }
export function getUserManagement() {
  const cached = state.__userManagementFoundationV1;
  if (cached && cached.passwordPolicy !== userManagementPasswordPolicy) {
    // Keep pending create/update recovery state; replacing the singleton here
    // would silently discard its gates and unresolved commit evidence.
    throw new DomainError('SERVICE_RESTART_REQUIRED', '服务仍缓存旧的访客密码规则，请重启应用后重新登录；当前密码要求为6～12位', 503, true);
  }
  if (cached && cached.deletePolicy !== userManagementDeletePolicy) throw new DomainError('SERVICE_RESTART_REQUIRED', '访客管理能力已更新，请重启应用后重新登录', 503, true);
  return state.__userManagementFoundationV1 ??= createManagement();
}
