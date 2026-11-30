require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { readFileSync } = require('node:fs');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const Database = require('better-sqlite3');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');

test('POST users rejects stale password-policy singleton without replacing it; fresh bootstrap accepts 123456 through the real Route', async t => {
  const root = await mkdtemp(join(tmpdir(), 'users-password-policy-api-'));
  const db = new Database(':memory:');
  t.after(async () => { delete globalThis.__userAuthFoundationV1; delete globalThis.__userManagementFoundationV1; db.close(); await rm(root, { recursive: true, force: true }); });
  db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8'));
  initializeAdmin(db);
  const users = createUserRepository(db, () => true);
  const auth = createUserAuthService({ guestMode: false, users, passwords: userPasswords, credentials: null, activities: { async stop() {} } });
  auth.initialize();
  globalThis.__userAuthFoundationV1 = auth;
  const original = Module._load;
  let route;
  try {
    Module._load = function(id, ...args) {
      if (id === '@/infrastructure/database/database.server') return { database: db, userSchemaCompatible: true };
      if (id === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode: false }) };
      if (id === '@/infrastructure/application-config-root') return { applicationConfigRoot: root };
      return original.call(this, id, ...args);
    };
    route = require('../src/app/api/users/route.ts');
  } finally { Module._load = original; }
  const request = () => new Request('http://0.0.0.0:3000/api/users', {
    method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' },
    body: JSON.stringify({ name: '六位密码访客', password: '123456', projectIds: [], workspaceIds: [], allowedTools: [] }),
  });
  for (const passwordPolicy of [undefined, 'guest-password-12-128-v0']) {
    const cached = { ...(passwordPolicy ? { passwordPolicy } : {}), create() { throw Error('stale validator must never execute'); } };
    globalThis.__userManagementFoundationV1 = cached;
    const response = await route.POST(request());
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error.code, 'SERVICE_RESTART_REQUIRED');
    assert.match(body.error.message, /重启/);
    assert.equal(globalThis.__userManagementFoundationV1, cached, 'unknown operations must retain their cached recovery state');
    assert.equal(users.list().length, 1);
  }
  delete globalThis.__userManagementFoundationV1;
  const response = await route.POST(request());
  assert.equal(response.status, 201, await response.clone().text());
  const user = (await response.json()).data;
  assert.equal(user.name, '六位密码访客');
  assert.equal(await userPasswords.verify('123456', users.get(user.id).passwordHash), true);
  assert.equal(globalThis.__userManagementFoundationV1.passwordPolicy, 'guest-password-6-12-v1');
});
