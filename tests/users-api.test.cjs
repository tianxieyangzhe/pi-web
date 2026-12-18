require('./register.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { mkdtemp, mkdir, writeFile, rm, readFile, copyFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { createCatalogService } = require('../src/application/catalog-service.ts');
const { createProjectRepository } = require('../src/infrastructure/database/project-repository.ts');
const { loadUserSettings } = require('../src/infrastructure/auth/user-settings.server.ts');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { matchesUserSchema } = require('../src/infrastructure/database/user-schema-compatibility.ts');
const { matchesTargetSchema } = require('../src/infrastructure/database/schema-compatibility.ts');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserManagementService } = require('../src/application/user-management-service.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');
const { createUserDirectories } = require('../src/infrastructure/auth/user-directories.server.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');
const { assertUserIntegrationReady } = require('../src/application/user-development-access.ts');
const schema = readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8');
const baseline = ['core-schema.sql', 'workspace-schema.sql', 'assistant-schema.sql', 'image-schema.sql'].map(name => readFileSync(join(__dirname, '../src/infrastructure/database', name), 'utf8')).join('\n');
const password = '123456';
const client = () => randomBytes(32).toString('base64url');
async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'users-api-'));
  const db = new Database(':memory:'); db.exec(baseline + schema); initializeAdmin(db);
  const users = createUserRepository(db, () => matchesUserSchema(db, schema));
  const credentials = createUserCredentials(randomBytes(32));
  const auth = createUserAuthService({ users: options.wrapUsers ? options.wrapUsers(users) : users, credentials, passwords: userPasswords, guestMode: options.guestMode ?? true,
    activities: options.activities ?? { async stop() {} }, logoutWaitMs: options.logoutWaitMs, now: options.now, changed: options.changed });
  auth.initialize();
  const management = createUserManagementService({ users, auth, passwords: userPasswords, guestMode: options.guestMode ?? true,
    validateScope() {}, validateTools(tools) { if (tools.length) throw Error('not adapted'); },
    createDirectory: name => createUserDirectories(root).create(name) });
  const admin = options.guestMode === false ? { cookie: null } : await auth.login({ name: 'admin', password: 'admin' });
  t.after(async () => { db.close(); await rm(root, { recursive: true, force: true }); });
  const create = name => management.create(admin.cookie, { name, password });
  return { root, db, users, auth, credentials, management, admin, create };
}

test('users API: fixed admin, create defaults, private directory, offline update and immutable identity', async t => {
  const f = await fixture(t, { guestMode: false });
  const user = await f.create('张三');
  assert.equal(user.onlineStatus, 'offline');
  assert.deepEqual(user.allowedTools, []);
  assert.ok(!('passwordHash' in user));
  assert.equal(user.permissions.canEdit, true);
  assert.deepEqual(user.permissions, f.management.get(null, user.id).permissions);
  assert.equal((await f.management.get(null, user.id)).name, '张三');
  assert.throws(() => f.db.prepare("DELETE FROM users WHERE id='admin'").run(), /immutable/);
  assert.throws(() => f.db.prepare("INSERT OR REPLACE INTO users SELECT * FROM users WHERE id='admin'").run(), /immutable/);
  assert.throws(() => f.db.prepare("UPDATE users SET revision=2 WHERE id='admin'").run(), /immutable|CHECK/);
  await assert.rejects(f.management.update(null, 'admin', null, {}), { code: 'ADMIN_IMMUTABLE' });
  const updated = await f.management.update(null, user.id, `"user:${user.id}:1"`, { status: 'disabled', projectIds: [], workspaceIds: [], allowedTools: [] });
  assert.equal(updated.revision, 2);
  assert.equal(updated.status, 'disabled');
  await assert.rejects(f.management.update(null, user.id, `"user:${user.id}:1"`, { status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [] }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(f.create('张三'), { code: 'USER_NAME_EXISTS' });
  await assert.rejects(f.create('../escape'), { code: 'INVALID_INPUT' });
  await assert.rejects(f.create('Ａｄｍｉｎ'), { code: 'INVALID_INPUT' });
  await assert.rejects(f.management.create(null, { name: '张四', password, is_admin: true }), { code: 'INVALID_INPUT' });
  for (const field of ['projectIds', 'workspaceIds', 'allowedTools']) {
    for (const invalid of [null, false, '', {}]) {
      await assert.rejects(f.management.create(null, { name: '非法集合', password, [field]: invalid }), { code: 'INVALID_INPUT', status: 400 });
    }
  }
  assert.equal(f.users.byName('非法集合'), null);
  await assert.rejects(readFile(join(f.root, 'users', '非法集合')), { code: 'ENOENT' });
});

test('users API accepts 6–12 character passwords without complexity and applies the same bounds to resets', async t => {
  const f = await fixture(t);
  const create = (name, password) => f.management.create(f.admin.cookie, { name, password });
  for (const invalid of ['12345', '1234567890123']) {
    await assert.rejects(create('非法密码', invalid), { code: 'INVALID_INPUT', status: 400 });
    assert.equal(f.users.byName('非法密码'), null);
  }
  const user = await create('密码边界', '123456');
  const login = await f.auth.login({ name: user.name, password: '123456', clientId: client() });
  await f.auth.logout(login.cookie);
  for (const invalid of ['12345', '1234567890123']) {
    await assert.rejects(f.management.update(f.admin.cookie, user.id, `"user:${user.id}:1"`, {
      status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [], password: invalid,
    }), { code: 'INVALID_INPUT', status: 400 });
    assert.equal(f.users.get(user.id).revision, 1);
  }
  const updated = await f.management.update(f.admin.cookie, user.id, `"user:${user.id}:1"`, {
    status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [], password: 'abcdefghijkl',
  });
  assert.equal(updated.revision, 2);
  await assert.rejects(f.auth.login({ name: user.name, password: '123456', clientId: client() }), { code: 'INVALID_CREDENTIALS' });
  const reset = await f.auth.login({ name: user.name, password: 'abcdefghijkl', clientId: client() });
  await f.auth.logout(reset.cookie);
  const unicode = await create('中文密码', '一二三四五六');
  assert.ok(unicode.id);
  const spaces = await create('空格密码', '      ');
  assert.ok(spaces.id);
});

test('auth API: one global guest, same client recovery, copied credentials, no IP or idle expiry, nonce revocation', async t => {
  let time = Date.now();
  const f = await fixture(t, { now: () => time });
  const a = await f.create('甲'), b = await f.create('乙');
  const clientId = client();
  const login = await f.auth.login({ name: '甲', password, clientId }, null, '192.0.2.1');
  time += 1000 * 60 * 60 * 24 * 500;
  assert.equal(f.auth.session(login.cookie).user.id, a.id);
  const recovered = await f.auth.login({ name: '甲', password, clientId });
  assert.equal(recovered.cookie, login.cookie);
  assert.equal(f.users.get(a.id).loginIp, '192.0.2.1');
  assert.equal((await f.auth.login({ name: '甲', password, clientId }, login.cookie, '192.0.2.9')).cookie, login.cookie);
  const other = await f.auth.login({ name: '乙', password, clientId: client() });
  assert.equal(f.auth.session(login.cookie).authenticated, false);
  assert.equal(f.auth.session(other.cookie).user.id, b.id);
  const replacement = await f.auth.login({ name: '甲', password, clientId: client() });
  assert.equal(f.auth.session(other.cookie).authenticated, false);
  assert.equal(f.auth.session(replacement.cookie).user.id, a.id);
  await assert.rejects(f.auth.login({ name: '甲', password: 'bad', clientId }), { code: 'INVALID_CREDENTIALS' });
  await assert.rejects(f.auth.login({ name: '甲', password }), { code: 'INVALID_INPUT' });
  await assert.rejects(f.management.update(f.admin.cookie, a.id, `"user:${a.id}:1"`, { status: 'disabled', projectIds: [], workspaceIds: [], allowedTools: [] }), { code: 'USER_ONLINE' });
  await f.auth.login({ name: 'admin', password: 'admin' });
  assert.throws(() => f.db.prepare("UPDATE users SET online_status='online' WHERE id=?").run(b.id), /UNIQUE/);
  await f.auth.forceLogout(f.admin.cookie, a.id, 'stop-1');
  assert.equal(f.auth.session(login.cookie).authenticated, false);
  const fresh = await f.auth.login({ name: '甲', password, clientId });
  assert.notEqual(fresh.cookie, login.cookie);
  await f.auth.forceLogout(f.admin.cookie, a.id, 'stop-1');
  assert.equal(f.auth.session(fresh.cookie).authenticated, true, 'old control retry must not revoke new login');
  await f.auth.logout(fresh.cookie);
  assert.equal(f.users.get(a.id).onlineStatus, 'offline');
  assert.equal(f.users.get(a.id).loginIp, null);
  assert.equal((await f.auth.login({ name: '乙', password, clientId: client() })).identity.user.id, b.id);
});

test('auth API publishes login, revocation and completed offline facts', async t => {
  const changes = [];
  const f = await fixture(t, { changed: () => changes.push(true) });
  const user = await f.create('通知用户');
  changes.length = 0;
  const login = await f.auth.login({ name: user.name, password, clientId: client() });
  assert.equal(changes.length, 1);
  await f.auth.login({ name: user.name, password, clientId: f.credentials.decode(login.cookie).clientId });
  assert.equal(changes.length, 1, 'reusing the same login does not change online facts');
  await f.auth.logout(login.cookie);
  assert.equal(changes.length, 3, 'revocation and confirmed offline each notify subscribers');
  assert.equal(f.users.get(user.id).onlineStatus, 'offline');
});

test('auth API: concurrent clients leave exactly one valid login and matching clients reuse one nonce', async t => {
  const f = await fixture(t);
  await f.create('甲');
  const results = await Promise.allSettled([client(), client()].map(clientId => f.auth.login({ name: '甲', password, clientId })));
  const successes = results.filter(result => result.status === 'fulfilled').map(result => result.value);
  assert.ok(successes.length >= 1);
  const active = successes.filter(result => f.auth.session(result.cookie).authenticated);
  assert.equal(active.length, 1);
  const winner = active[0];
  await f.auth.logout(winner.cookie);
  const clientId = client();
  const pair = await Promise.all([1, 2].map(() => f.auth.login({ name: '甲', password, clientId })));
  assert.equal(pair[0].cookie, pair[1].cookie);
});

test('auth API: takeover validates passwords, stops old activity and stale logout cannot revoke replacement', async t => {
  let stops = 0;
  const f = await fixture(t, { activities: { async stop() { stops++; } } });
  const user = await f.create('接管用户');
  const first = await f.auth.login({ name: user.name, password, clientId: client() });
  await assert.rejects(f.auth.login({ name: user.name, password: 'wrong', clientId: client() }), { code: 'INVALID_CREDENTIALS' });
  assert.equal(f.auth.session(first.cookie).authenticated, true);
  assert.equal(stops, 0);
  const second = await f.auth.login({ name: user.name, password, clientId: client() }, null, '192.0.2.2');
  assert.notEqual(first.cookie, second.cookie);
  assert.equal(stops, 1);
  assert.equal(f.auth.session(first.cookie).authenticated, false);
  assert.equal(f.auth.session(second.cookie).authenticated, true);
  assert.equal(f.users.get(user.id).loginIp, '192.0.2.2');
  await f.auth.logout(first.cookie);
  assert.equal(f.auth.session(second.cookie).authenticated, true);
});

test('auth API: takeover revokes immediately but issues no new login while cancellation is pending', async t => {
  let complete;
  const stopped = new Promise(resolve => { complete = resolve; });
  const f = await fixture(t, { activities: { stop: () => stopped }, logoutWaitMs: 5 });
  const user = await f.create('等待接管');
  const first = await f.auth.login({ name: user.name, password, clientId: client() });
  await assert.rejects(f.auth.login({ name: user.name, password, clientId: client() }), { code: 'USER_LOGOUT_PENDING' });
  assert.equal(f.auth.session(first.cookie).authenticated, false);
  assert.equal(f.users.get(user.id).onlineStatus, 'online');
  await assert.rejects(f.auth.login({ name: user.name, password, clientId: client() }), { code: 'USER_CONFIGURATION_BUSY' });
  complete();
  await f.auth.forceLogout(f.admin.cookie, user.id, 'finish-takeover');
  const next = await f.auth.login({ name: user.name, password, clientId: client() });
  assert.equal(f.auth.session(next.cookie).authenticated, true);
});

test('auth API: voluntary logout releases the login slot without stopping activity', async t => {
  let stopCalls = 0;
  const f = await fixture(t, { activities: { async stop() { stopCalls++; } } });
  const a = await f.create('甲');
  const clientId = client();
  const login = await f.auth.login({ name: '甲', password, clientId });
  assert.deepEqual(await f.auth.logout(login.cookie), { loggedOut: true });
  assert.equal(f.auth.session(login.cookie).authenticated, false);
  assert.equal(f.users.get(a.id).onlineStatus, 'offline');
  assert.equal(stopCalls, 0);
  const reopened = await f.auth.login({ name: '甲', password, clientId });
  assert.equal(f.auth.session(reopened.cookie).authenticated, true);
});

test('auth API: pending forced logout revokes immediately and retains global slot until activities settle', async t => {
  let complete;
  const stopped = new Promise(resolve => { complete = resolve; });
  const f = await fixture(t, { activities: { stop: () => stopped }, logoutWaitMs: 5 });
  const a = await f.create('甲'); await f.create('乙');
  const clientId = client();
  const login = await f.auth.login({ name: '甲', password, clientId });
  await assert.rejects(f.auth.forceLogout(f.admin.cookie, a.id, 'pending'), { code: 'USER_LOGOUT_PENDING' });
  assert.equal(f.auth.session(login.cookie).authenticated, false);
  assert.equal(f.users.get(a.id).onlineStatus, 'online');
  await assert.rejects(f.auth.login({ name: '甲', password, clientId }), { code: 'USER_CONFIGURATION_BUSY' });
  await assert.rejects(f.auth.login({ name: '乙', password, clientId: client() }), { code: 'GUEST_ALREADY_ONLINE' });
  complete();
  await f.auth.forceLogout(f.admin.cookie, a.id, 'pending');
  assert.equal(f.users.get(a.id).onlineStatus, 'offline');
});

test('auth API: disabled mode ignores cookie and absent users; incompatible guest startup rejects', async () => {
  const db = new Database(':memory:'); db.exec(baseline);
  try {
    const users = createUserRepository(db, () => false);
    const auth = createUserAuthService({ guestMode: false, users, passwords: userPasswords, credentials: null, activities: { async stop() {} } });
    auth.initialize();
    assert.deepEqual(auth.session('invalid'), { guestMode: false, authenticated: true, user: { id: 'admin', name: 'admin' },
      permissions: { canManageUsers: false, canConfigureTools: true, decisionRequired: false } });
    assert.equal(auth.authenticate('invalid'), null);
    await assert.rejects(auth.login({ name: 'admin', password: 'admin' }), { code: 'GUEST_MODE_DISABLED' });
    assert.doesNotThrow(() => assertUserIntegrationReady(false, '/api/projects'));
    assert.doesNotThrow(() => assertUserIntegrationReady(true, '/api/projects'));
    assert.ok(matchesTargetSchema(db, baseline, true));
    db.exec(schema);
    assert.ok(matchesTargetSchema(db, baseline, true));
    assert.ok(matchesUserSchema(db, schema));
    db.exec('DROP TRIGGER users_admin_delete');
    assert.equal(matchesUserSchema(db, schema), false);
    assert.ok(matchesTargetSchema(db, baseline, true));
    const guest = createUserAuthService({ guestMode: true, users, passwords: userPasswords, credentials: createUserCredentials(randomBytes(32)), activities: { async stop() {} } });
    assert.throws(() => guest.initialize(), { code: 'SCHEMA_INCOMPATIBLE' });
  } finally { db.close(); }
});

test('disabled-mode original project API remains usable with absent or malformed users, independent of authentication', async () => {
  for (const userSchema of ['', schema, 'CREATE TABLE users (legacy TEXT)']) {
    const db = new Database(':memory:'); db.exec(baseline + userSchema);
    try {
      const projects = createProjectRepository(db);
      const catalog = createCatalogService({ projects, agents: {}, mcps: {}, normalizeProjectRoot: value => value });
      const created = catalog.createProject({ name: 'Original', rootPath: '/original-project' });
      const list = catalog.listProjects();
      assert.equal(list.length, 1);
      assert.equal(list[0].id, created.id);
      const updated = catalog.updateProject(created.id, { name: 'Updated' }, list[0].writeETag);
      catalog.deleteProject(created.id, catalog.presentProject(updated).writeETag);
      assert.deepEqual(catalog.listProjects(), []);
      assert.ok(matchesTargetSchema(db, baseline, true));
    } finally { db.close(); }
  }
});

test('auth/session application API uses whole-file startup settings and ignores any configured secret', async t => {
  const root = await mkdtemp(join(tmpdir(), 'user-auth-config-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const local = join(root, 'local'), global = join(root, 'global');
  await mkdir(local); await mkdir(global);
  await writeFile(join(global, 'settings.json'), JSON.stringify({ hasGuest: true }));
  const f = await fixture(t, { guestMode: false });
  const fromSettings = () => {
    const config = loadUserSettings(local, global);
    assert.equal('secret' in config, false);
    const service = createUserAuthService({ guestMode: config.guestMode, users: f.users, passwords: userPasswords,
      credentials: config.guestMode ? createUserCredentials(randomBytes(32)) : null, activities: { async stop() {} } });
    service.initialize();
    return service;
  };
  assert.equal(fromSettings().session(null).guestMode, true);
  assert.equal(fromSettings().session(null).authenticated, false);
  await writeFile(join(local, 'settings.json'), JSON.stringify({ hasGuest: false, user_auth_secret: 123 }));
  assert.equal(fromSettings().session('invalid').authenticated, true);
  await writeFile(join(local, 'settings.json'), '{}');
  assert.equal(fromSettings().session(null).guestMode, false);
  await writeFile(join(local, 'settings.json'), '{"hasGuest":true,"user_auth_secret":false}');
  assert.equal(fromSettings().session(null).guestMode, true);
  for (const settings of [{hasGuest:'false'},{hasGuest:null},{hasGuest:1},{has_guest:true},{has_guest:false},{has_guest:true,hasGuest:true}]) {
    await writeFile(join(local, 'settings.json'), JSON.stringify(settings));
    assert.throws(() => fromSettings().session(null), { code: 'USER_CONFIGURATION_ERROR' });
  }
});

test('users API: resource allocation serialized, existing directories never adopted, data preserved', async t => {
  const f = await fixture(t, { guestMode: false });
  const now = new Date().toISOString();
  f.db.prepare("INSERT INTO projects(id,name,kind,root_path,status,created_at,updated_at) VALUES ('p','P','code','/controlled/project','active',?,?)").run(now, now);
  const a = await f.management.create(null, { name: '甲', password, projectIds: ['p'] });
  await assert.rejects(f.management.create(null, { name: '乙', password, projectIds: ['p'] }), { code: 'RESOURCE_ALREADY_ASSIGNED' });
  assert.equal(f.users.list().length, 2);
  await assert.rejects(readFile(join(f.root, 'users', '乙')), { code: 'ENOENT' });
  await mkdir(join(f.root, 'users', '已有'));
  await writeFile(join(f.root, 'users', '已有', 'keep'), 'untouched');
  await assert.rejects(f.create('已有'), { code: 'USER_DIRECTORY_EXISTS' });
  assert.equal(await readFile(join(f.root, 'users', '已有', 'keep'), 'utf8'), 'untouched');
  assert.equal(f.users.get(a.id).projectIds[0], 'p');
});

test('project delete API removes only affected offline grants and rolls back all changes on SQL failure', async t => {
  const f = await fixture(t, { guestMode: false });
  const catalog = createCatalogService({ projects: createProjectRepository(f.db), agents: {}, mcps: {}, normalizeProjectRoot: value => value });
  const p = catalog.createProject({ name: 'P', rootPath: '/project-delete' });
  const q = catalog.createProject({ name: 'Q', rootPath: '/project-retained' });
  const owner = await f.management.create(null, { name: '所有者', password, projectIds: [p.id, q.id] });
  const other = await f.create('其他用户');
  const before = f.users.get(owner.id), otherBefore = f.users.get(other.id);
  f.db.exec(`CREATE TRIGGER controlled_project_delete_failure BEFORE DELETE ON projects
    BEGIN SELECT RAISE(ABORT,'controlled project failure'); END;`);
  assert.throws(() => catalog.deleteProject(p.id, catalog.presentProject(p).writeETag), /controlled project failure/);
  assert.deepEqual(f.users.get(owner.id), before);
  assert.ok(catalog.getProject(p.id));
  f.db.exec('DROP TRIGGER controlled_project_delete_failure');
  catalog.deleteProject(p.id, catalog.presentProject(p).writeETag);
  const after = f.users.get(owner.id);
  assert.equal(catalog.getProject(p.id), null);
  assert.deepEqual(after.projectIds, [q.id]);
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual({ ...after, projectIds: before.projectIds, revision: before.revision, updatedAt: before.updatedAt }, before);
  assert.deepEqual(f.users.get(other.id), otherBefore);
  assert.throws(() => catalog.deleteProject(q.id, 'stale'), { code: 'WRITE_CONFLICT' });
  assert.deepEqual(f.users.get(owner.id), after);
});

test('project delete API rejects online assignees without changing project or user', async t => {
  const f = await fixture(t);
  const catalog = createCatalogService({ projects: createProjectRepository(f.db), agents: {}, mcps: {}, normalizeProjectRoot: value => value });
  const project = catalog.createProject({ name: 'P', rootPath: '/online-project' });
  const user = await f.management.create(f.admin.cookie, { name: '在线用户', password, projectIds: [project.id] });
  const login = await f.auth.login({ name: user.name, password, clientId: client() });
  const before = f.users.get(user.id);
  assert.throws(() => catalog.deleteProject(project.id, catalog.presentProject(project).writeETag), { code: 'RESOURCE_USER_ONLINE' });
  assert.deepEqual(f.users.get(user.id), before);
  assert.ok(catalog.getProject(project.id));
  await f.auth.logout(login.cookie);
  catalog.deleteProject(project.id, catalog.presentProject(project).writeETag);
  assert.deepEqual(f.users.get(user.id).projectIds, []);
});

test('force-logout API cancels despite IP SQL failure, retains gate and slot, and completes on same-key retry', async t => {
  let failClear = true, stopCalls = 0;
  const f = await fixture(t, {
    activities: { async stop() { stopCalls++; } },
    wrapUsers(users) { return new Proxy(users, { get(target, key) {
      if (key === 'clearLoginIp') return id => { if (failClear) throw Error('controlled IP SQL failure'); return target.clearLoginIp(id); };
      return target[key];
    } }); },
  });
  const user = await f.create('收尾用户'); await f.create('等待用户');
  const clientId = client();
  const login = await f.auth.login({ name: user.name, password, clientId }, null, '192.0.2.8');
  await assert.rejects(f.auth.forceLogout(f.admin.cookie, user.id, 'sql-stop'), { code: 'USER_LOGOUT_FAILED' });
  assert.equal(stopCalls, 1);
  assert.equal(f.auth.session(login.cookie).authenticated, false);
  assert.equal(f.users.get(user.id).onlineStatus, 'online');
  await assert.rejects(f.auth.login({ name: user.name, password, clientId }), { code: 'USER_CONFIGURATION_BUSY' });
  await assert.rejects(f.auth.login({ name: '等待用户', password, clientId: client() }), { code: 'GUEST_ALREADY_ONLINE' });
  failClear = false;
  await f.auth.forceLogout(f.admin.cookie, user.id, 'sql-stop');
  assert.equal(f.users.get(user.id).onlineStatus, 'offline');
  assert.equal(f.users.get(user.id).loginIp, null);
  const fresh = await f.auth.login({ name: user.name, password, clientId });
  await f.auth.forceLogout(f.admin.cookie, user.id, 'sql-stop');
  assert.equal(f.auth.session(fresh.cookie).authenticated, true);
});

test('auth/session API keeps trusted business usable after reset failure and rejects guest-mode startup', async t => {
  const f = await fixture(t, { guestMode: false });
  const user = await f.create('重置失败用户');
  f.users.setOnline(user.id, user.revision, '192.0.2.4');
  const before = f.users.get(user.id);
  const failingUsers = new Proxy(f.users, { get(target, key) {
    if (key === 'resetOnline') return () => { throw Error('controlled startup reset failure'); };
    return target[key];
  } });
  const dependencies = { users: failingUsers, passwords: userPasswords, credentials: f.credentials, activities: { async stop() {} } };
  const disabled = createUserAuthService({ ...dependencies, guestMode: false });
  assert.doesNotThrow(() => disabled.initialize());
  assert.deepEqual(disabled.session(null), { guestMode: false, authenticated: true, user: { id: 'admin', name: 'admin' },
    permissions: { canManageUsers: false, canConfigureTools: true, decisionRequired: false } });
  assert.throws(() => disabled.requireAdmin(null), { code: 'USER_MANAGEMENT_UNAVAILABLE' });
  assert.deepEqual(f.users.get(user.id), before);
  const catalog = createCatalogService({ projects: createProjectRepository(f.db), agents: {}, mcps: {}, normalizeProjectRoot: value => value });
  const project = catalog.createProject({ name: '仍可使用', rootPath: '/reset-failure-project' });
  assert.equal(catalog.getProject(project.id).name, '仍可使用');
  const enabled = createUserAuthService({ ...dependencies, guestMode: true });
  assert.throws(() => enabled.initialize(), /controlled startup reset failure/);
  assert.throws(() => enabled.session(null), { code: 'USER_MANAGEMENT_UNAVAILABLE' });
});

test('startup register resets temporary user facts before auth/session HTTP and never repeats on requests or build', async t => {
  const root = await mkdtemp(join(tmpdir(), 'user-startup-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'runtime', 'database'), { recursive: true });
  await mkdir(join(root, '.data'));
  for (const name of ['core-schema.sql', 'workspace-schema.sql', 'assistant-schema.sql', 'image-schema.sql', 'image-schema-v1.sql', 'users-schema.sql', 'guest-sessions-schema.sql']) {
    await copyFile(join(__dirname, '../src/infrastructure/database', name), join(root, 'runtime/database', name));
  }
  await writeFile(join(root, 'settings.json'), '{}');
  const db = new Database(join(root, '.data/ai-workspace-v5.sqlite'));
  db.exec(baseline + schema); initializeAdmin(db);
  const users = createUserRepository(db, () => true);
  const timestamp = new Date().toISOString();
  users.insert({ id: 'startup-user', name: '启动用户', status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [],
    passwordHash: 'controlled-hash', revision: 7, onlineStatus: 'online', loginIp: '192.0.2.3', createdAt: timestamp, updatedAt: timestamp });
  db.prepare("UPDATE users SET online_status='online' WHERE id='admin'").run();
  const before = users.get('startup-user'); db.close();
  const program = `
    require(${JSON.stringify(join(__dirname, 'register.cjs'))});
    const assert=require('node:assert/strict');
    (async()=>{
      const {register}=require(${JSON.stringify(join(__dirname, '../src/instrumentation.ts'))});
      process.env.NEXT_PHASE='phase-production-build';
      await register();
      const Database=require(${JSON.stringify(require.resolve('better-sqlite3'))});
      const check=new Database('.data/ai-workspace-v5.sqlite');
      assert.equal(check.prepare("SELECT online_status FROM users WHERE id='startup-user'").get().online_status,'online');
      process.env.NEXT_PHASE='';
      await register();
      const row=check.prepare("SELECT * FROM users WHERE id='startup-user'").get();
      assert.equal(row.online_status,'offline'); assert.equal(row.login_ip,null); assert.equal(row.revision,7);
      assert.equal(check.prepare("SELECT online_status FROM users WHERE id='admin'").get().online_status,'offline');
      const route=require(${JSON.stringify(join(__dirname, '../src/app/api/auth/session/route.ts'))});
      const response=route.GET(new Request('http://localhost/api/auth/session'));
      assert.equal(response.status,200); assert.equal((await response.json()).data.authenticated,true);
      check.prepare("UPDATE users SET online_status='online' WHERE id='startup-user'").run();
      await register(); route.GET(new Request('http://localhost/api/auth/session'));
      assert.equal(check.prepare("SELECT online_status FROM users WHERE id='startup-user'").get().online_status,'online');
      check.prepare("UPDATE users SET online_status='offline' WHERE id='startup-user'").run();
      check.close();
      require(${JSON.stringify(join(__dirname, '../src/infrastructure/database/database.server.ts'))}).database.close();
    })().catch(error=>{console.error(error);process.exitCode=1});
  `;
  const result = spawnSync(process.execPath, ['-e', program], { cwd: root, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, NEXT_RUNTIME: 'nodejs', NEXT_PHASE: '', INIT_CWD: root, AI_WORKSPACE_DB_PATH: '' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const inspect = new Database(join(root, '.data/ai-workspace-v5.sqlite'));
  try {
    const after = createUserRepository(inspect, () => true).get('startup-user');
    assert.deepEqual(after, { ...before, onlineStatus: 'offline', loginIp: null });
  } finally { inspect.close(); }
});
