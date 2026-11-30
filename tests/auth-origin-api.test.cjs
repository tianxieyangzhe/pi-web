require('./register.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const Module = require('node:module');
const Database = require('better-sqlite3');
const { createUserRepository, initializeAdmin } = require('../src/infrastructure/database/user-repository.ts');
const { createUserAuthService } = require('../src/application/user-auth-service.ts');
const { createUserCredentials } = require('../src/infrastructure/auth/user-credentials.server.ts');

test('admin login/logout HTTP API uses browser Host despite Next listening URL, and rejects cross-origin or malformed hosts', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(join(__dirname, '../src/infrastructure/database/users-schema.sql'), 'utf8'));
  initializeAdmin(db);
  const users = createUserRepository(db, () => true);
  const activities = { async stop() {} };
  const auth = createUserAuthService({ guestMode: true, users, credentials: createUserCredentials(randomBytes(32)), logoutWaitMs: 15,
    passwords: { async verify() { throw Error('admin uses fixed credentials'); }, async hash() { throw Error('unused'); } },
    activities });
  auth.initialize();
  const originalLoad = Module._load;
  let login, logout;
  try {
    Module._load = function(id, ...args) {
      if (id === '@/bootstrap/users.server') return { getUserAuth: () => auth };
      return originalLoad.call(this, id, ...args);
    };
    login = require('../src/app/api/auth/login/route.ts').POST;
    logout = require('../src/app/api/auth/logout/route.ts').POST;
  } finally { Module._load = originalLoad; }

  const request = (host, origin, options = {}) => new Request(`${options.protocol ?? 'http:'}//0.0.0.0:3000/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(host === null ? {} : { host }),
      ...(origin === null ? {} : { origin }), ...options.headers },
    body: JSON.stringify({ name: 'admin', password: options.password ?? 'admin' }),
  });
  for (const [host, origin] of [
    ['localhost:3000', 'http://localhost:3000'],
    ['192.0.2.10:3000', 'http://192.0.2.10:3000'],
    ['workspace.example:3000', 'http://workspace.example:3000'],
    ['[::1]:3000', 'http://[::1]:3000'],
    ['localhost:80', 'http://localhost'],
    [null, 'http://0.0.0.0:3000'],
  ]) {
    const response = await login(request(host, origin));
    assert.equal(response.status, 200, `${host}: ${await response.clone().text()}`);
    assert.equal((await response.json()).data.user.name, 'admin');
    const cookie = response.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^user_auth=.+/);
    const ended = await logout(new Request('http://0.0.0.0:3000/api/auth/logout', {
      method: 'POST', headers: { ...(host === null ? {} : { host }), origin, cookie },
    }));
    assert.equal(ended.status, 200);
    assert.equal(users.get('admin').onlineStatus, 'offline');
  }
  for (const [host, origin] of [
    ['localhost:3000', null], ['localhost:3000', 'null'],
    ['localhost:3000', 'http://evil.example'],
    ['localhost:3000', 'http://localhost:3001'],
    ['localhost:3000', 'https://localhost:3000'],
    ['localhost:3000', 'http://localhost:3000/path'],
    ['localhost:3000,evil.example', 'http://evil.example'],
    ['evil.example@localhost:3000', 'http://localhost:3000'],
    ['localhost:3000/path', 'http://localhost:3000'],
    ['localhost:99999', 'http://localhost:99999'],
  ]) {
    const response = await login(request(host, origin));
    assert.equal(response.status, 403, `${host} / ${origin}`);
    assert.equal((await response.json()).error.code, 'ORIGIN_REJECTED');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(users.get('admin').onlineStatus, 'offline');
  }
  const forged = await login(request('localhost:3000', 'https://evil.example', {
    headers: { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https', forwarded: 'host=evil.example;proto=https' },
  }));
  assert.equal(forged.status, 403);
  const wrongPassword = await login(request('192.0.2.10:3000', 'http://192.0.2.10:3000', { password: 'wrong' }));
  assert.equal(wrongPassword.status, 401);
  assert.equal((await wrongPassword.json()).error.code, 'INVALID_CREDENTIALS');
  const https = await login(request('workspace.example', 'https://workspace.example', { protocol: 'https:' }));
  assert.equal(https.status, 200);
  assert.match(https.headers.get('set-cookie'), /; Secure$/);

  const logoutRequest = (cookie, origin = 'https://workspace.example') => new Request('https://0.0.0.0:3000/api/auth/logout', {
    method: 'POST', headers: { host: 'workspace.example', origin, cookie },
  });
  const secureCookie = https.headers.get('set-cookie').split(';')[0];
  const rejectedLogout = await logout(logoutRequest(secureCookie, 'https://evil.example'));
  assert.equal(rejectedLogout.status, 403);
  assert.equal(rejectedLogout.headers.get('set-cookie'), null);
  assert.equal(auth.session(secureCookie.split('=')[1]).authenticated, true);

  let release;
  activities.stop = () => new Promise(resolve => { release = resolve; });
  const pending = await logout(logoutRequest(secureCookie));
  assert.equal(pending.status, 409);
  assert.equal((await pending.json()).error.code, 'USER_LOGOUT_PENDING');
  assert.match(pending.headers.get('set-cookie'), /^user_auth=;/);
  assert.match(pending.headers.get('set-cookie'), /Max-Age=0/);
  assert.match(pending.headers.get('set-cookie'), /; Secure$/);
  assert.equal(auth.session(secureCookie.split('=')[1]).authenticated, false);
  assert.equal(users.get('admin').onlineStatus, 'online', 'do not claim offline before activities settle');
  release();
  await new Promise(setImmediate);
  assert.equal(users.get('admin').onlineStatus, 'offline');
  assert.equal((await logout(logoutRequest(secureCookie))).status, 200, 'logout remains idempotent');

  const signedIn = await auth.login({ name: 'admin', password: 'admin' });
  activities.stop = async () => { throw Error('controlled cleanup failure'); };
  const failed = await logout(logoutRequest('user_auth=' + signedIn.cookie));
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error.code, 'USER_LOGOUT_FAILED');
  assert.match(failed.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(auth.session(signedIn.cookie).authenticated, false);
  activities.stop = async () => {};
  assert.equal((await logout(logoutRequest('user_auth=' + signedIn.cookie))).status, 200);
});
