require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { readFileSync, mkdirSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const Database = require('better-sqlite3');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');
const { createUserManagementService } = require('../src/application/user-management-service.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');

test('guest project/workspace Session APIs persist only private guest rows, bind independent Pi identities, isolate keys and preserve original sessions', { timeout: 15000 }, async t => {
  let auth, f;
  const originalLoad = Module._load;
  Module._load = function(id, ...args) {
    if (id === '@/bootstrap/users.server') return { getUserAuth: () => auth };
    if (id === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode: true }) };
    // Resolved when the service executes, after the temporary fixture exists.
    if (id === '@/infrastructure/application-config-root') return { get applicationConfigRoot() { return f.root; } };
    return originalLoad.call(this, id, ...args);
  };
  t.after(() => { Module._load = originalLoad; f?.close(); });
  try {
    const { fixture } = require('./workspace-fixture.cjs');
    const { createProjectRepository } = require('../src/infrastructure/database/project-repository.ts');
    const { createSessionRepository } = require('../src/infrastructure/database/session-repository.ts');
    const { createCatalogService } = require('../src/application/catalog-service.ts');
    const { createProjectSessionService } = require('../src/application/project-session-service.ts');
    const { createSessionExecutionService } = require('../src/application/session-execution-service.ts');
    const { createProjectOperationStore } = require('../src/infrastructure/projects/operation-journal.server.ts');
    const { withUserRequest } = require('../src/application/user-actor.ts');
    const { createApplicationEventQueries } = require('../src/infrastructure/database/application-event-queries.ts');
    const preparedTools = [];
    const prepareTools = async (options, search, roots) => {
      preparedTools.push({ options, search, roots: roots() });
      return { enabledTools: options.enabledTools, decisionEnabled: options.decisionEnabled };
    };
    f = fixture({ prepareTools });
    const userSchema = readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8');
    f.db.exec(userSchema); initializeAdmin(f.db);
    f.db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/guest-sessions-schema.sql'), 'utf8'));
    const users = createUserRepository(f.db, () => true);
    auth = createUserAuthService({ users, guestMode: true, passwords: userPasswords, credentials: createUserCredentials(randomBytes(32)), activities: { async stop() {} } });
    auth.initialize();
    const admin = await auth.login({ name: 'admin', password: 'admin' });
    const management = createUserManagementService({ users, auth, passwords: userPasswords, guestMode: true, validateTools() {}, validateScope() {},
      async createDirectory(name) { mkdirSync(join(f.root, 'users', name), { recursive: true }); return { verify() {}, async removeIfEmpty() {} }; } });
    const projects = createProjectRepository(f.db), sessions = createSessionRepository(f.db);
    const p = projects.create({ name: 'P', rootPath: f.a, kind: 'code', description: null, status: 'active' });
    const w = f.repository.save(null, { name: 'W', projects: [{ rootPath: f.b }], defaultProjectIndex: 0 }, 'w');
    const first = await management.create(admin.cookie, { name: 'Guest A', password: '123456', projectIds: [p.id], workspaceIds: [w.id] });
    const second = await management.create(admin.cookie, { name: 'Guest B', password: '123456' });
    const catalog = createCatalogService({ projects, agents: { list: () => [] }, mcps: { list: () => [] }, normalizeProjectRoot: value => value });
    const operations = createProjectOperationStore(join(f.root, 'journal'));
    const projectApi = createProjectSessionService({ projects, sessions, operations });
    const execution = createSessionExecutionService({ projects, sessions, catalog, runtime: f.runtime, operations });
    const as = (cookie, action) => withUserRequest(new Request('http://localhost/api', { headers: { cookie: 'user_auth=' + cookie } }), action);
    const oldProject = as(admin.cookie, () => projectApi.create(p.id, { purpose: 'Administrator' }, 'same-key'));
    const oldWorkspace = await as(admin.cookie, () => f.service.createSession(w.id, { purpose: 'Administrator' }, 'same-key'));
    const originals = () => ({ projects: f.db.prepare('SELECT * FROM sessions ORDER BY id').all(), workspaces: f.db.prepare('SELECT * FROM workspace_sessions ORDER BY id').all() });
    const baseline = originals();
    const guestClient = randomBytes(32).toString('base64url');
    let guest = await auth.login({ name: first.name, password: '123456', clientId: guestClient });
    assert.deepEqual(as(guest.cookie, () => projectApi.list(p.id)), []);
    assert.deepEqual(as(guest.cookie, () => f.service.sessions(w.id)), []);
    assert.throws(() => as(guest.cookie, () => projectApi.summary(p.id, oldProject.id)), { code: 'NOT_FOUND', status: 404 });
    assert.throws(() => as(guest.cookie, () => f.service.session(w.id, oldWorkspace.id)), { code: 'NOT_FOUND', status: 404 });
    const gp = as(guest.cookie, () => projectApi.create(p.id, { purpose: 'Guest project' }, 'same-key'));
    const gw = await as(guest.cookie, () => f.service.createSession(w.id, { purpose: 'Guest workspace' }, 'same-key'));
    assert.notEqual(gp.id, oldProject.id); assert.notEqual(gw.id, oldWorkspace.id);
    assert.equal(gp.allowedActions.delete.allowed, true);
    assert.equal(as(guest.cookie, () => projectApi.create(p.id, { purpose: 'Guest project' }, 'same-key')).id, gp.id);
    assert.equal((await as(guest.cookie, () => f.service.createSession(w.id, { purpose: 'Guest workspace' }, 'same-key'))).id, gw.id);
    assert.throws(() => as(guest.cookie, () => projectApi.create(p.id, { purpose: 'Changed' }, 'same-key')), { code: 'IDEMPOTENCY_CONFLICT' });
    assert.throws(() => as(admin.cookie, () => projectApi.summary(p.id, gp.id)), { code: 'NOT_FOUND' });
    assert.deepEqual(as(admin.cookie, () => projectApi.list(p.id)).map(s => s.id), [oldProject.id]);
    assert.deepEqual(as(admin.cookie, () => f.service.sessions(w.id)).map(s => s.id), [oldWorkspace.id]);
    assert.deepEqual(originals(), baseline);
    const openedP = await as(guest.cookie, () => execution.open(gp.id, 'open'));
    const openedW = await as(guest.cookie, () => f.service.open(w.id, gw.id));
    const nativeRows = f.db.prepare('SELECT * FROM guest_sessions ORDER BY scope').all();
    assert.equal(nativeRows.length, 2);
    assert.ok(nativeRows.every(row => row.user_id === first.id && row.native_ref_json));
    const refs = nativeRows.map(row => JSON.parse(row.native_ref_json));
    assert.notEqual(refs[0].sessionId, refs[1].sessionId); assert.notEqual(refs[0].sessionFile, refs[1].sessionFile);
    assert.deepEqual(new Set(refs.map(ref => ref.cwd)), new Set([f.a, f.b]));
    // Message API accepts a guest's plain message and derives tool authorization
    // on the server. Even explicit false is a forbidden tool override.
    const { createSessionToolsService } = require('../src/application/session-tools-service.ts');
    const evidence = { entryIds: [], requests: [] };
    f.runtime.operationEvidence = () => evidence;
    const accepted = [];
    const messageApi = createSessionToolsService({ projects, sessions, runtime: f.runtime, operations, catalog, prepareTools,
      assertWritable() {}, present: value => value,
      execution: { assertLease: execution.assertLease, hasLease: execution.hasLease, deleteSession: execution.deleteSession,
        accept(id, content, references, settle, webSearch, toolSearch, tools) {
          accepted.push({ id, content, tools }); settle(); return { accepted: true, sessionId: id };
        } },
    });
    for (const override of [{ toolSearch: false }, { toolSearch: true }, { toolOptions: { enabledTools: ['bash'], decisionEnabled: false } }]) {
      assert.throws(() => as(guest.cookie, () => messageApi.accept(p.id, gp.id, { content: 'Hello', ...override }, 'override', openedP.leaseId)), { code: 'FORBIDDEN', status: 403 });
      await assert.rejects(as(guest.cookie, () => f.service.accept(w.id, gw.id, { content: 'Hello', ...override }, 'override', openedW.leaseId)), { code: 'FORBIDDEN', status: 403 });
    }
    assert.equal(preparedTools.length, 0, 'rejected overrides must not prepare tools or invoke Pi');
    assert.equal((await as(guest.cookie, () => messageApi.accept(p.id, gp.id, { content: 'Plain project message' }, 'guest-message', openedP.leaseId))).accepted, true);
    assert.equal(accepted.length, 1);
    assert.equal((await as(guest.cookie, () => f.service.accept(w.id, gw.id, { content: 'Plain workspace message' }, 'guest-message', openedW.leaseId))).accepted, true);
    as(guest.cookie, () => f.service.close(gw.id, openedW.leaseId));
    await auth.logout(guest.cookie);
    assert.equal(auth.session(guest.cookie).authenticated, false);
    guest = await auth.login({ name: first.name, password: '123456', clientId: guestClient });
    const reconnected = await as(guest.cookie, () => f.service.open(w.id, gw.id));
    assert.equal(reconnected.status, 'running');
    const frames = [];
    const disconnect = f.service.events.subscribe(gw.id, reconnected.leaseId, frame => frames.push(frame), () => {});
    assert.equal(frames.find(frame => frame.event === 'ready').data.activity.running, true);
    f.finish(); await new Promise(resolve => setImmediate(resolve));
    disconnect();
    const settled = await as(guest.cookie, () => f.service.open(w.id, gw.id));
    assert.equal(settled.status, 'ready');
    as(guest.cookie, () => f.service.close(gw.id, settled.leaseId));
    assert.equal(f.sent.at(-1).id, gw.id);
    assert.equal(f.sent.filter(item => item.id === gw.id).length, 1);
    assert.equal(preparedTools.length, 2);
    for (const prepared of preparedTools) {
      assert.deepEqual(prepared.options, { enabledTools: [], decisionEnabled: true }, 'empty admin authorization must not add default tools');
      assert.equal(prepared.search, false);
      assert.deepEqual(prepared.roots.write, [realpathSync(join(f.root, 'users', first.name))]);
    }
    assert.deepEqual(originals(), baseline);
    as(guest.cookie, () => execution.closeLease(gp.id, openedP.leaseId));
    as(guest.cookie, () => f.service.close(gw.id, openedW.leaseId));
    const secondOpen = await as(guest.cookie, () => execution.open(gp.id, 'reopen'));
    as(guest.cookie, () => execution.closeLease(gp.id, secondOpen.leaseId));
    assert.deepEqual(f.db.prepare('SELECT * FROM guest_sessions ORDER BY scope').all(), nativeRows, 'reopen must preserve the exact native identities');
    const candidate = as(guest.cookie, () => projectApi.create(p.id, { purpose: 'Collision candidate' }, 'collision-key'));
    const initialize = f.runtime.initializeProject;
    f.runtime.initializeProject = async (_input, commit) => { commit(refs[0]); throw Error('collision must fail before creating a handle'); };
    await assert.rejects(as(guest.cookie, () => execution.open(candidate.id, 'collision-open')), { code: 'REQUEST_UNKNOWN', status: 409 });
    f.runtime.initializeProject = initialize;
    assert.equal(f.db.prepare('SELECT native_ref_json FROM guest_sessions WHERE id=?').get(candidate.id).native_ref_json, null);
    assert.deepEqual(originals(), baseline);
    const queries = createApplicationEventQueries(f.db);
    const active = id => id !== candidate.id;
    assert.deepEqual(as(guest.cookie, () => queries.navigation(active, active, { projectIds: [p.id], workspaceIds: [w.id] })), { ['project:' + p.id]: [gp.id], ['workspace:' + w.id]: [gw.id] });
    assert.deepEqual(as(admin.cookie, () => queries.navigation(active, active)), { ['project:' + p.id]: [oldProject.id], ['workspace:' + w.id]: [oldWorkspace.id] });
    assert.equal(as(guest.cookie, () => queries.ownsSession('projects', p.id, oldProject.id)), false);
    await auth.logout(guest.cookie);
    await management.update(admin.cookie, first.id, `"user:${first.id}:1"`, { status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [] });
    await management.update(admin.cookie, second.id, `"user:${second.id}:1"`, { status: 'enabled', projectIds: [p.id], workspaceIds: [w.id], allowedTools: [] });
    const transferred = await auth.login({ name: second.name, password: '123456', clientId: randomBytes(32).toString('base64url') });
    assert.deepEqual(as(transferred.cookie, () => projectApi.list(p.id)), []);
    assert.deepEqual(as(transferred.cookie, () => f.service.sessions(w.id)), []);
    assert.throws(() => as(transferred.cookie, () => projectApi.summary(p.id, gp.id)), { code: 'NOT_FOUND' });
    assert.throws(() => as(transferred.cookie, () => f.service.session(w.id, gw.id)), { code: 'NOT_FOUND' });
    const gp2 = as(transferred.cookie, () => projectApi.create(p.id, { purpose: 'New owner' }, 'same-key'));
    const gw2 = await as(transferred.cookie, () => f.service.createSession(w.id, { purpose: 'New owner' }, 'same-key'));
    assert.notEqual(gp2.id, gp.id); assert.notEqual(gw2.id, gw.id);
    assert.equal(f.db.prepare('SELECT count(*) AS count FROM guest_sessions').get().count, 5);
    await assert.rejects(as(transferred.cookie, () => messageApi.delete(p.id, gp.id)), { code: 'NOT_FOUND', status: 404 });
    await assert.rejects(as(transferred.cookie, () => messageApi.delete(p.id, oldProject.id)), { code: 'NOT_FOUND', status: 404 });
    await assert.rejects(as(transferred.cookie, () => f.service.deleteSession(w.id, gw.id)), { code: 'NOT_FOUND', status: 404 });
    await assert.rejects(as(transferred.cookie, () => f.service.deleteSession(w.id, oldWorkspace.id)), { code: 'NOT_FOUND', status: 404 });
    await as(transferred.cookie, () => execution.open(gp2.id, 'delete-open'));
    await as(transferred.cookie, () => f.service.open(w.id, gw2.id));
    assert.deepEqual(await as(transferred.cookie, () => messageApi.delete(p.id, gp2.id)), { deleted: true, sessionId: gp2.id });
    assert.deepEqual(await as(transferred.cookie, () => f.service.deleteSession(w.id, gw2.id)), { deleted: true, sessionId: gw2.id });
    assert.equal(f.db.prepare('SELECT count(*) AS count FROM guest_sessions').get().count, 3);
    assert.deepEqual(as(transferred.cookie, () => projectApi.list(p.id)), []);
    assert.deepEqual(as(transferred.cookie, () => f.service.sessions(w.id)), []);
    assert.deepEqual(originals(), baseline);
    await auth.logout(transferred.cookie);

    // Existing databases stay untouched; only guest Session operations are blocked.
    const legacy = new Database(':memory:');
    try {
      legacy.exec(require('../src/infrastructure/database/schema.server.ts').targetSchema + userSchema); initializeAdmin(legacy);
      const legacyProjects = createProjectRepository(legacy), legacySessions = createSessionRepository(legacy);
      legacy.prepare('INSERT INTO projects SELECT ?,?,?,?,?,?,?,?').run(p.id, 'P', null, 'code', f.a, 'active', p.createdAt, p.updatedAt);
      const legacyApi = createProjectSessionService({ projects: legacyProjects, sessions: legacySessions, operations: createProjectOperationStore(join(f.root, 'legacy-journal')) });
      const guestAgain = await auth.login({ name: second.name, password: '123456', clientId: randomBytes(32).toString('base64url') });
      assert.throws(() => as(guestAgain.cookie, () => legacyApi.list(p.id)), { code: 'SCHEMA_INCOMPATIBLE', status: 409 });
      assert.throws(() => as(guestAgain.cookie, () => legacyApi.create(p.id, {}, 'legacy-key')), { code: 'SCHEMA_INCOMPATIBLE', status: 409 });
      assert.equal(legacy.prepare("SELECT 1 FROM sqlite_master WHERE name='guest_sessions'").get(), undefined);
      assert.equal(legacy.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
      assert.ok(as(admin.cookie, () => legacyApi.create(p.id, {}, 'admin-still-works')).id);
    } finally { legacy.close(); }
  } finally { Module._load = originalLoad; }
});
