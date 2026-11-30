require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');
const { createUserManagementService } = require('../src/application/user-management-service.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');

function stream(response) {
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder(), frames = [];
  let text = '';
  return {
    async next(resource, event = 'snapshot') {
      for (;;) {
        const index = frames.findIndex(frame => frame.event === event && frame.data.resource === resource);
        if (index >= 0) return frames.splice(index, 1)[0].data;
        const chunk = await reader.read();
        if (chunk.done) throw Error('stream ended');
        text += decoder.decode(chunk.value, { stream: true });
        let end;
        while ((end = text.indexOf('\n\n')) >= 0) {
          const frame = text.slice(0, end); text = text.slice(end + 2);
          if (frame.startsWith(':')) continue;
          const lines = frame.split('\n');
          frames.push({ event: lines[0].slice(7), data: JSON.parse(lines[1].slice(6)) });
        }
      }
    }, close: () => reader.cancel(),
  };
}

test('resource HTTP and SSE APIs share identity across module copies and expose only granted project/workspace IDs and activities', { timeout: 10000 }, async t => {
  let auth, management, f, guestMode = true;
  const originalLoad = Module._load;
  const routeModules = [];
  Module._load = function(id, ...args) {
    if (id === '@/bootstrap/users.server') return { getUserAuth: () => auth, getUserManagement: () => management };
    if (id === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode }) };
    return originalLoad.call(this, id, ...args);
  };
  t.after(() => { Module._load = originalLoad; for (const path of routeModules) delete require.cache[path]; f?.close(); });
  try {
    // Services retain the first user-actor module, just like instrumentation's
    // globally cached services; HTTP/SSE routes load a second copy below.
    const { fixture } = require('./workspace-fixture.cjs');
    const { createCatalogService } = require('../src/application/catalog-service.ts');
    const { createProjectRepository } = require('../src/infrastructure/database/project-repository.ts');
    const { createSessionRepository } = require('../src/infrastructure/database/session-repository.ts');
    const { createProjectSessionService } = require('../src/application/project-session-service.ts');
    const { applicationChanges } = require('../src/application/application-changes.ts');
    f = fixture();
    if (!f.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get()) f.db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8'));
    initializeAdmin(f.db);
    f.db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/guest-sessions-schema.sql'), 'utf8'));
    const users = createUserRepository(f.db, () => true);
    auth = createUserAuthService({ users, guestMode: true, credentials: createUserCredentials(randomBytes(32)), passwords: userPasswords, activities: { async stop() {} } });
    auth.initialize();
    const projects = createProjectRepository(f.db), sessions = createSessionRepository(f.db);
    const p = projects.create({ name: 'Granted project', description: null, kind: 'code', rootPath: f.a, status: 'active' });
    const hidden = projects.create({ name: 'Hidden project', description: null, kind: 'code', rootPath: f.b, status: 'active' });
    const w = f.repository.save(null, { name: 'Granted workspace', projects: [{ rootPath: f.a }], defaultProjectIndex: 0 }, 'w1');
    const hiddenW = f.repository.save(null, { name: 'Hidden workspace', projects: [{ rootPath: f.b }], defaultProjectIndex: 0 }, 'w2');
    const ps = sessions.create({ projectId: p.id, purpose: '', agentId: null, agentSnapshot: null, mcpIds: [], mcpSnapshots: [] });
    const hiddenPs = sessions.create({ projectId: hidden.id, purpose: '', agentId: null, agentSnapshot: null, mcpIds: [], mcpSnapshots: [] });
    const ws = f.repository.createSession(w.id, undefined, '', 'ws1');
    const hiddenWs = f.repository.createSession(hiddenW.id, undefined, '', 'ws2');
    const catalog = createCatalogService({ projects, agents: { list: () => [] }, mcps: { list: () => [{ id: 'private-mcp' }] }, normalizeProjectRoot: value => value });
    const projectSessions = createProjectSessionService({ projects, sessions, operations: { list: () => [] } });
    const activityReads = [];
    const activity = { activitySnapshot(id) { activityReads.push(id); return { running: true }; } };
    const services = { catalog, projectSessions, execution: { events: activity } };
    const workspaceServices = { ...f.service, events: activity };
    const savedLoader = Module._load;
    Module._load = function(id, ...args) {
      if (id === './composition-root.server' || id === '@/bootstrap/composition-root.server') return { services };
      if (id === './workspace.server' || id === '@/bootstrap/workspace.server') return { workspaceServices };
      if (id === './project-rules.server' || id === '@/bootstrap/project-rules.server') return { projectRulesService: {} };
      if (id === '@/infrastructure/database/database.server') return { database: f.db };
      return savedLoader.call(this, id, ...args);
    };
    const actorPath = require.resolve('../src/application/user-actor.ts');
    delete require.cache[actorPath];
    const route = relative => { const path = require.resolve(relative); routeModules.push(path); delete require.cache[path]; return require(path); };
    const projectsRoute = route('../src/app/api/projects/route.ts');
    const workspaceRoute = route('../src/app/api/workspaces/[[...segments]]/route.ts');
    const eventsRoute = route('../src/app/api/events/route.ts');
    const projectRoute = route('../src/app/api/projects/[projectId]/route.ts');
    const projectRulesRoute = route('../src/app/api/projects/[projectId]/agent-rules/route.ts');
    const workspaceRulesRoute = route('../src/app/api/workspaces/[workspaceId]/projects/[projectId]/agent-rules/route.ts');
    const actor = require(actorPath);
    const admin = await auth.login({ name: 'admin', password: 'admin' });
    management = createUserManagementService({ users, auth, passwords: userPasswords, guestMode: true,
      validateTools() {}, validateScope() {}, createDirectory: async () => ({ verify() {}, async removeIfEmpty() {} }) });
    await management.create(admin.cookie, { name: 'Scoped guest', password: '123456', projectIds: [p.id], workspaceIds: [w.id], allowedTools: [] });
    await management.create(admin.cookie, { name: 'Empty guest', password: '123456' });
    let guest = await auth.login({ name: 'Scoped guest', password: '123456', clientId: randomBytes(32).toString('base64url') });
    const request = (path, cookie) => new Request('http://localhost' + path, { headers: cookie ? { cookie: 'user_auth=' + cookie } : {} });
    const workspacesGet = (cookie, segments = []) => workspaceRoute.GET(request('/api/workspaces', cookie), { params: Promise.resolve({ segments }) });
    assert.equal(projectsRoute.GET(request('/api/projects')).status, 401);
    assert.equal((await workspacesGet()).status, 401);
    for (let i = 0; i < 3; i++) {
      const [guestProjects, adminProjects, guestWorkspaces, adminWorkspaces] = await Promise.all([
        projectsRoute.GET(request('/api/projects', guest.cookie)).json(), projectsRoute.GET(request('/api/projects', admin.cookie)).json(),
        workspacesGet(guest.cookie).then(r => r.json()), workspacesGet(admin.cookie).then(r => r.json()),
      ]);
      assert.deepEqual(guestProjects.data.map(v => v.id), [p.id]);
      assert.equal(adminProjects.data.length, 2);
      assert.deepEqual(guestWorkspaces.data.map(v => v.id), [w.id]);
      assert.equal(adminWorkspaces.data.length, 2);
    }
    assert.equal((await workspacesGet(guest.cookie, [hiddenW.id])).status, 404);
    const deniedSessions = `/api/projects/${hidden.id}/sessions`;
    const guestRequest = (method, body = {}) => new Request('http://localhost/api', {
      method, headers: { cookie: 'user_auth=' + guest.cookie, host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', 'idempotency-key': 'guest-private-key' }, body: JSON.stringify(body),
    });
    const expectForbidden = async response => {
      const result = await response;
      assert.equal(result.status, 403);
      assert.equal((await result.json()).error.code, 'FORBIDDEN');
    };
    const projectParams = { params: Promise.resolve({ projectId: p.id }) };
    await expectForbidden(projectsRoute.POST(guestRequest('POST')));
    await expectForbidden(projectRoute.PATCH(guestRequest('PATCH'), projectParams));
    await expectForbidden(projectRoute.DELETE(guestRequest('DELETE'), projectParams));
    for (const [method, segments] of [['POST', []], ['PUT', [w.id]], ['DELETE', [w.id]]]) {
      await expectForbidden(workspaceRoute[method](guestRequest(method), { params: Promise.resolve({ segments }) }));
    }
    for (const method of ['POST', 'PUT', 'PATCH']) {
      await expectForbidden(projectRulesRoute[method](guestRequest(method), projectParams));
      await expectForbidden(workspaceRulesRoute[method](guestRequest(method), { params: Promise.resolve({ workspaceId: w.id, projectId: w.projects[0].id }) }));
    }
    const sessionResponse = await workspaceRoute.POST(guestRequest('POST', { purpose: 'Private guest session' }), { params: Promise.resolve({ segments: [w.id, 'sessions'] }) });
    assert.equal(sessionResponse.status, 201);
    const { data: ownWorkspaceSession } = await sessionResponse.json();
    const foreignDelete = await workspaceRoute.DELETE(guestRequest('DELETE'), { params: Promise.resolve({ segments: [w.id, 'sessions', ws.id] }) });
    assert.equal(foreignDelete.status, 404);
    const referenceResponse = await workspaceRoute.DELETE(guestRequest('DELETE'), { params: Promise.resolve({ segments: [w.id, 'sessions', ownWorkspaceSession.id, 'context-files'] }) });
    assert.equal((await referenceResponse.json()).error.code, 'RUNTIME_NOT_OPEN');
    assert.deepEqual(projects.get(p.id), p);
    assert.deepEqual(f.repository.get(w.id), w);
    const ownWorkspaceResource = `/api/workspaces/${w.id}/sessions`;
    const resources = ['catalog', 'navigation', deniedSessions, ownWorkspaceResource];
    const open = cookie => eventsRoute.GET(request('/api/events?' + new URLSearchParams({ resources: JSON.stringify(resources) }), cookie));
    assert.equal(open(null).status, 401);
    const s = stream(open(guest.cookie));
    try {
      const catalog = (await s.next('catalog')).data;
      assert.deepEqual(catalog.projects.map(v => v.id), [p.id]);
      assert.deepEqual(catalog.workspaces.map(v => v.id), [w.id]);
      assert.deepEqual(catalog.mcps, []);
      const expected = { ['project:' + p.id]: [], ['workspace:' + w.id]: [ownWorkspaceSession.id] };
      assert.deepEqual((await s.next('navigation')).data, expected);
      assert.equal((await s.next(deniedSessions, 'resource_error')).error.code, 'NOT_FOUND');
      assert.ok(!activityReads.includes(hiddenPs.id) && !activityReads.includes(hiddenWs.id));
      assert.equal((await s.next(ownWorkspaceResource)).data[0].purpose, 'Private guest session');
      f.db.prepare('UPDATE guest_sessions SET purpose=? WHERE id=?').run('Updated private session', ownWorkspaceSession.id);
      applicationChanges.publish({ topic: 'session', key: ownWorkspaceSession.id });
      assert.equal((await s.next(ownWorkspaceResource)).data[0].purpose, 'Updated private session', 'match predicates must also run in the subscribing guest context');
      projects.update(p.id, { name: 'Updated granted project' });
      applicationChanges.publish({ topic: 'catalog' });
      assert.equal((await s.next('catalog')).data.projects[0].name, 'Updated granted project');
      await auth.logout(guest.cookie);
      applicationChanges.publish({ topic: 'catalog' });
      assert.equal((await s.next('catalog', 'resource_error')).error.code, 'UNAUTHENTICATED', 'later snapshots must reauthenticate instead of reusing the connection identity');
    } finally { await s.close(); }
    await auth.logout(guest.cookie);
    guest = await auth.login({ name: 'Empty guest', password: '123456', clientId: randomBytes(32).toString('base64url') });
    const empty = stream(open(guest.cookie));
    try {
      const catalog = (await empty.next('catalog')).data;
      assert.deepEqual(catalog.projects, []); assert.deepEqual(catalog.workspaces, []);
      assert.deepEqual((await empty.next('navigation')).data, {});
    } finally { await empty.close(); }
    // Legacy cached services must not silently fall back to trusted behavior.
    services.catalog = actor.guardUserService({ listProjects: () => [{ id: 'would-leak' }] });
    const blocked = projectsRoute.GET(request('/api/projects', guest.cookie));
    assert.equal(blocked.status, 503);
    assert.equal((await blocked.json()).error.code, 'SERVICE_RESTART_REQUIRED');
    guestMode = false;
    assert.equal(projectsRoute.GET(request('/api/projects')).status, 200, 'trusted mode retains its original behavior');
  } finally { Module._load = originalLoad; }
});
