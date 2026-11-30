require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const Database = require('better-sqlite3');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserManagementService } = require('../src/application/user-management-service.ts');
const { createUserDeletionStore } = require('../src/infrastructure/auth/user-deletion-store.server.ts');
const { createUserDirectories } = require('../src/infrastructure/auth/user-directories.server.ts');
const { recoverUserDeletions } = require('../src/application/user-deletion-service.ts');
const { usersTargetSchema } = require('../src/infrastructure/database/schema.server.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');
async function fixture(t, overrides = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'delete-user-api-'))), db = new Database(':memory:');
  db.pragma('foreign_keys=ON'); db.exec(usersTargetSchema); initializeAdmin(db);
  t.after(() => { db.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const users = createUserRepository(db, () => true), store = createUserDeletionStore(root);
  const auth = createUserAuthService({ users, passwords: userPasswords, credentials: createUserCredentials(require('node:crypto').randomBytes(32)), guestMode: true, activities: { async stop() {} } });
  auth.initialize(); const admin = await auth.login({ name: 'admin', password: 'admin' });
  const deps = { users, auth, guestMode: true, passwords: userPasswords, deletions: store, validateScope() {}, validateTools() {}, createDirectory: name => createUserDirectories(root).create(name), ...overrides };
  let service = createUserManagementService(deps);
  const load = Module._load; Module._load = function(name, ...args) { return name === '@/bootstrap/users.server' ? { getUserManagement: () => service } : load.call(this, name, ...args); };
  const route = require.resolve('../src/app/api/users/[userId]/route.ts'); delete require.cache[route];
  let DELETE; try { ({ DELETE } = require(route)); } finally { Module._load = load; delete require.cache[route]; }
  return { root, db, users, auth, store, admin, deps, get service() { return service; }, set service(value) { service = value; },
    create: name => service.create(admin.cookie, { name, password: '123456' }),
    async remove(user, options = {}) {
      const headers = { host: 'localhost', origin: 'http://localhost', cookie: 'user_auth=' + admin.cookie, 'if-match': `"user:${user.id}:${user.revision}"`, ...options.headers };
      const response = await DELETE(new Request('http://localhost/api/users/' + user.id + (options.query ?? ''), { method: 'DELETE', headers, ...(options.body === undefined ? {} : { body: options.body }) }), { params: Promise.resolve({ userId: user.id }) });
      return { status: response.status, body: await response.json() };
    },
  };
}

test('DELETE users HTTP authorizes offline revision, deletes only project-local personal files and guest rows, never follows links or deletes native history', async t => {
  const f = await fixture(t), a = await f.create('Visitor'), b = await f.create('Other');
  const userDir = path.join(f.root, 'users', a.name), otherDir = path.join(f.root, 'users', b.name), outside = path.join(f.root, 'project-source');
  fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep'); fs.writeFileSync(path.join(otherDir, 'keep.txt'), 'other');
  fs.mkdirSync(path.join(userDir, 'nested')); fs.writeFileSync(path.join(userDir, 'nested/output.txt'), 'delete');
  fs.symlinkSync(outside, path.join(userDir, 'linked-project'));
  f.db.prepare("INSERT INTO projects(id,name,root_path,kind,status,created_at,updated_at) VALUES('p','P',?,'code','active','now','now')").run(outside);
  f.db.prepare("INSERT INTO sessions(id,project_id,created_at,updated_at) VALUES('admin-session','p','now','now')").run();
  const native = path.join(f.root, 'native.jsonl'); fs.writeFileSync(native, 'Pi history');
  f.db.prepare("INSERT INTO guest_sessions(id,user_id,scope,project_id,native_ref_json,created_at,updated_at) VALUES('guest',?,'project','p',?,'now','now')").run(a.id, JSON.stringify({ kind: 'pi', cwd: outside, sessionId: 'guest-native', sessionFile: native }));
  f.db.prepare("INSERT INTO guest_sessions(id,user_id,scope,project_id,created_at,updated_at) VALUES('other-guest',?,'project','p','now','now')").run(b.id);
  assert.equal(f.service.get(f.admin.cookie, a.id).permissions.canDelete, true);
  for (const [options, status, code] of [
    [{ headers: { cookie: '' } }, 401, 'UNAUTHENTICATED'], [{ headers: { origin: 'http://foreign' } }, 403, 'ORIGIN_REJECTED'],
    [{ headers: { 'if-match': '' } }, 428, 'PRECONDITION_REQUIRED'], [{ headers: { 'if-match': '"stale"' } }, 409, 'VERSION_CONFLICT'],
    [{ body: '{}' }, 400, 'INVALID_INPUT'], [{ query: '?path=/tmp' }, 400, 'INVALID_INPUT'],
  ]) { const r = await f.remove(a, options); assert.equal(r.status, status); assert.equal(r.body.error.code, code); }
  assert.equal((await f.remove({ id: 'admin', revision: 1 })).body.error.code, 'ADMIN_IMMUTABLE');
  const login = await f.auth.login({ name: a.name, password: '123456', clientId: require('node:crypto').randomBytes(32).toString('base64url') });
  assert.equal(f.service.get(f.admin.cookie, a.id).permissions.canDelete, false);
  assert.equal((await f.remove(a)).body.error.code, 'USER_ONLINE');
  assert.equal((await f.remove(b, { headers: { cookie: 'user_auth=' + login.cookie } })).body.error.code, 'FORBIDDEN');
  await f.auth.logout(login.cookie);
  const deleted = await f.remove(a); assert.equal(deleted.status, 200); assert.deepEqual(deleted.body.data, { deleted: true, userId: a.id });
  assert.equal(f.users.get(a.id), null); assert.equal(fs.existsSync(userDir), false);
  assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep'); assert.equal(fs.readFileSync(path.join(otherDir, 'keep.txt'), 'utf8'), 'other');
  assert.equal(fs.readFileSync(native, 'utf8'), 'Pi history'); assert.ok(f.users.get(b.id));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 1);
  assert.deepEqual(f.db.prepare('SELECT id FROM guest_sessions').all(), [{ id: 'other-guest' }]);
  assert.deepEqual(f.db.pragma('foreign_key_check'), []); assert.equal(f.store.records().length, 0);
  assert.equal((await f.remove(a)).status, 404);
  assert.notEqual((await f.create('Visitor')).id, a.id);
});

test('DELETE users rolls back SQL and directory atomically and rejects configuration activity or missing directories', async t => {
  const f = await fixture(t), user = await f.create('Rollback');
  fs.writeFileSync(path.join(f.root, 'users', user.name, 'output.txt'), 'preserve');
  f.db.exec("CREATE TRIGGER controlled_failure BEFORE DELETE ON users WHEN OLD.name<>'admin' BEGIN SELECT RAISE(ABORT,'controlled'); END");
  const result = await f.remove(user); assert.equal(result.status, 500); assert.equal(result.body.error.code, 'USER_DELETE_FAILED');
  assert.ok(f.users.get(user.id)); assert.equal(fs.readFileSync(path.join(f.root, 'users', user.name, 'output.txt'), 'utf8'), 'preserve'); assert.equal(f.store.records().length, 0);
  f.db.exec('DROP TRIGGER controlled_failure');
  f.auth.blockConfiguration(user.id); assert.equal((await f.remove(user)).body.error.code, 'USER_CONFIGURATION_BUSY'); f.auth.releaseConfiguration(user.id);
  fs.rmSync(path.join(f.root, 'users', user.name), { recursive: true });
  assert.equal((await f.remove(user)).body.error.code, 'USER_DIRECTORY_UNAVAILABLE'); assert.ok(f.users.get(user.id));
  f.service = createUserManagementService({ ...f.deps, guestMode: false });
  assert.equal((await f.remove(user)).body.error.code, 'GUEST_MODE_DISABLED');
});

test('DELETE cleanup failure remains visible and retryable after the row is deleted, reserves the name and resumes after restart', async t => {
  const f = await fixture(t), user = await f.create('Cleanup');
  let fail = true;
  const broken = new Proxy(f.store, { get(target, key) { if (key === 'clean') return marker => { if (fail) throw Error('controlled cleanup failure'); return target.clean(marker); }; return target[key]; } });
  f.service = createUserManagementService({ ...f.deps, deletions: broken });
  const result = await f.remove(user); assert.equal(result.status, 500); assert.equal(result.body.error.code, 'USER_DELETE_CLEANUP_FAILED');
  assert.deepEqual(result.body.error.details, { deleted: true, cleanupPending: true }); assert.equal(f.users.get(user.id), null);
  assert.deepEqual(f.service.list(f.admin.cookie).pendingDeletions, [{ userId: user.id, name: user.name, revision: user.revision }]);
  await assert.rejects(f.create('Cleanup'), { code: 'USER_CONFIGURATION_BUSY' });
  fail = false;
  f.service = createUserManagementService({ ...f.deps, deletions: createUserDeletionStore(f.root) });
  assert.equal((await f.remove(user)).status, 200); assert.equal(f.store.records().length, 0);
  assert.ok(await f.create('Cleanup'));
});

test('DELETE reconciles an ambiguous committed transaction and refuses a live activity before touching files', async t => {
  const f = await fixture(t), user = await f.create('CommitUnknown');
  let busy = true;
  const repository = new Proxy(f.users, { get(target, key) {
    if (key === 'transaction') return action => { const result = target.transaction(action); throw Error('controlled post-commit error'); };
    return target[key];
  } });
  f.service = createUserManagementService({ ...f.deps, users: repository, hasActivities: () => busy });
  assert.equal((await f.remove(user)).body.error.code, 'USER_CONFIGURATION_BUSY'); assert.ok(fs.existsSync(path.join(f.root, 'users', user.name)));
  busy = false;
  assert.equal((await f.remove(user)).status, 200); assert.equal(f.users.get(user.id), null); assert.equal(f.store.records().length, 0);
});

test('DELETE stage interruption retains a durable marker and blocks login; startup-style recovery restores the original directory', async t => {
  const f = await fixture(t), user = await f.create('Interrupted');
  const broken = new Proxy(f.store, { get(target, key) { if (key === 'stage') return marker => { target.stage(marker); throw Error('controlled crash after rename'); }; return target[key]; } });
  f.service = createUserManagementService({ ...f.deps, deletions: broken });
  const result = await f.remove(user); assert.equal(result.body.error.code, 'USER_DELETE_UNKNOWN'); assert.equal(f.store.records().length, 1);
  await assert.rejects(f.auth.login({ name: user.name, password: '123456', clientId: require('node:crypto').randomBytes(32).toString('base64url') }), { code: 'USER_CONFIGURATION_BUSY' });
  recoverUserDeletions(f.users, createUserDeletionStore(f.root));
  assert.equal(f.store.records().length, 0); assert.ok(f.users.get(user.id)); assert.ok(fs.existsSync(path.join(f.root, 'users', user.name)));
});

test('deletion recovery application API restores uncommitted directories and finishes committed cleanup, rejects identity mismatches and damaged markers', async t => {
  const f = await fixture(t);
  let user = await f.create('BeforeRename'), marker = f.store.prepare(user);
  recoverUserDeletions(f.users, createUserDeletionStore(f.root)); assert.ok(f.users.get(user.id)); assert.equal(f.store.records().length, 0);
  user = await f.create('AfterRename'); marker = f.store.prepare(user); f.store.stage(marker);
  recoverUserDeletions(f.users, createUserDeletionStore(f.root)); assert.ok(fs.existsSync(path.join(f.root, 'users', user.name))); assert.ok(f.users.get(user.id));
  user = await f.create('AfterCommit'); marker = f.store.prepare(user); f.store.stage(marker); f.users.transaction(() => f.users.delete(user.id, user.name, user.revision));
  recoverUserDeletions(f.users, createUserDeletionStore(f.root)); assert.equal(f.store.records().length, 0); assert.equal(f.users.get(user.id), null);
  user = await f.create('AfterCleanup'); marker = f.store.prepare(user); f.store.stage(marker); f.users.transaction(() => f.users.delete(user.id, user.name, user.revision)); f.store.clean(marker);
  recoverUserDeletions(f.users, createUserDeletionStore(f.root)); assert.equal(f.store.records().length, 0);
  user = await f.create('Mismatch'); marker = f.store.prepare(user); f.store.stage(marker); fs.mkdirSync(path.join(f.root, 'users', user.name));
  assert.throws(() => recoverUserDeletions(f.users, createUserDeletionStore(f.root)), { code: 'USER_DELETE_UNKNOWN' });
  assert.ok(f.users.get(user.id)); assert.ok(fs.existsSync(path.join(f.root, 'users', '.user-delete-' + marker.deleteId + '.dir')));
  fs.rmdirSync(path.join(f.root, 'users', user.name)); recoverUserDeletions(f.users, createUserDeletionStore(f.root));
  fs.writeFileSync(path.join(f.root, 'users/.user-delete-invalid.json'), '{}');
  assert.throws(() => recoverUserDeletions(f.users, createUserDeletionStore(f.root)), { code: 'USER_DELETE_UNKNOWN' });
});
