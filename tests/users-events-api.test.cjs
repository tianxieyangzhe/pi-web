require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const Database = require('better-sqlite3');
const { DomainError } = require('../src/domain/errors.ts');
const { applicationChanges } = require('../src/application/application-changes.ts');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserManagementService } = require('../src/application/user-management-service.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');

test('GET events user management snapshots include committed creates, edits and online changes; guest gets resource_error and anonymous gets 401', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8'));
  initializeAdmin(db);
  const users = createUserRepository(db, () => true);
  const changed = () => applicationChanges.publish({ topic: 'users' });
  const auth = createUserAuthService({ guestMode: true, users, credentials: createUserCredentials(randomBytes(32)), passwords: userPasswords, activities: { async stop() {} }, changed });
  auth.initialize();
  const management = createUserManagementService({ users, auth, passwords: userPasswords, guestMode: true,
    validateScope() {}, validateTools() {}, createDirectory: async () => ({ verify() {}, async removeIfEmpty() {} }), changed });
  const admin = await auth.login({ name: 'admin', password: 'admin' });
  const original = Module._load;
  let events, routes, detail;
  try {
    Module._load = function(id, ...args) {
      if (id === '@/bootstrap/users.server') return { getUserAuth: () => auth, getUserManagement: () => management };
      if (id === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode: true }) };
      if (id === '@/bootstrap/application-events.server') return { resolveApplicationResource: resource => {
        if (resource === 'catalog') return { read: () => ({ projects: [] }), matches: () => false };
        throw new DomainError('INVALID_INPUT', 'unsupported', 400, true);
      } };
      return original.call(this, id, ...args);
    };
    events = require('../src/app/api/events/route.ts').GET;
    routes = require('../src/app/api/users/route.ts');
    detail = require('../src/app/api/users/[userId]/route.ts');
  } finally { Module._load = original; }
  const open = cookie => events(new Request('http://localhost/api/events?' + new URLSearchParams({ resources: JSON.stringify(['/api/users', 'catalog']) }), { headers: cookie ? { cookie: 'user_auth=' + cookie } : {} }));
  assert.equal(open(null).status, 401);
  const response = open(admin.cookie);
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  async function nextUserFrame(stream = reader) {
    for (;;) {
      const value = await stream.read();
      assert.equal(value.done, false);
      const text = new TextDecoder().decode(value.value);
      const frame = JSON.parse(text.split('\ndata: ')[1]);
      if (frame.resource === '/api/users') return { event: text.split('\n')[0], ...frame };
    }
  }
  assert.deepEqual((await nextUserFrame()).data.items.map(user => user.name), ['admin']);
  const writeRequest = (url, method, body, etag) => new Request('http://0.0.0.0:3000' + url, {
    method, headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: 'user_auth=' + admin.cookie, 'content-type': 'application/json', ...(etag ? { 'if-match': etag } : {}) }, body: JSON.stringify(body),
  });
  const password = '123456';
  const created = await routes.POST(writeRequest('/api/users', 'POST', { name: '管理页访客', password, projectIds: [], workspaceIds: [], allowedTools: [] }));
  assert.equal(created.status, 201);
  const user = (await created.json()).data;
  let frame = await nextUserFrame();
  assert.equal(frame.data.items.length, 2);
  assert.equal(frame.data.items[1].permissions.canEdit, true);
  assert.equal('passwordHash' in frame.data.items[1], false);
  const updated = await detail.PUT(writeRequest('/api/users/' + user.id, 'PUT', { status: 'enabled', projectIds: [], workspaceIds: [], allowedTools: [] }, created.headers.get('etag')), { params: Promise.resolve({ userId: user.id }) });
  assert.equal(updated.status, 200);
  frame = await nextUserFrame();
  assert.equal(frame.data.items[1].revision, 2);
  const guest = await auth.login({ name: user.name, password, clientId: randomBytes(32).toString('base64url') });
  frame = await nextUserFrame();
  assert.equal(frame.data.items[1].onlineStatus, 'online');
  assert.equal(frame.data.items[1].permissions.canEdit, false);
  assert.equal(frame.data.items[1].permissions.canForceLogout, true);
  const denied = open(guest.cookie);
  assert.equal(denied.status, 200);
  const guestReader = denied.body.getReader();
  try {
    const failure = await nextUserFrame(guestReader);
    assert.equal(failure.event, 'event: resource_error');
    assert.equal(failure.error.code, 'FORBIDDEN');
  } finally { await guestReader.cancel(); }
  await auth.logout(guest.cookie);
  frame = await nextUserFrame();
  // Revocation and confirmed offline may be coalesced into one snapshot.
  while (frame.data.items[1].onlineStatus !== 'offline') frame = await nextUserFrame();
  assert.equal(frame.data.items[1].permissions.canEdit, true);
});
