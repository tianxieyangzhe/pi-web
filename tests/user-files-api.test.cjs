require('./register.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

test('personal file APIs list, resolve, preview, download and delete within the current visitor directory', t => {
  const root = mkdtempSync(join(tmpdir(), 'user-files-api-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'users', '访客');
  mkdirSync(join(directory, 'folder'), { recursive: true });
  writeFileSync(join(directory, '.env'), 'personal output');
  writeFileSync(join(directory, 'a.txt'), 'hello');
  symlinkSync('folder', join(directory, 'linked'));
  writeFileSync(join(directory, 'folder', 'nested.txt'), 'nested');
  writeFileSync(join(directory, 'folder', 'main.go'), 'package main\n');
  mkdirSync(join(root, 'users', 'other'));
  writeFileSync(join(root, 'users', 'other', 'private.txt'), 'private');
  symlinkSync('../../other', join(directory, 'folder', 'linked-other'));
  const script = `
    require('./tests/register.cjs');
    const assert = require('node:assert/strict');
    const Module = require('node:module');
    const load = Module._load;
    let caller = '访客';
    Module._load = function(id, ...args) {
      if (id === '@/infrastructure/database/project-repository.server') return { projectRepository: {} };
      if (id === '@/application/user-actor') return { currentIdentity: () => ({ user: { name: caller } }), withUserRequest: (_request, run) => run() };
      return load.call(this, id, ...args);
    };
    const cp = require('node:child_process');
    cp.spawnSync = () => { throw Error('user file listing must not execute Git'); };
    const { createUserFiles } = require('./src/application/user-files-service.ts');
    const files = createUserFiles('访客');
    const listing = files.list();
    assert.deepEqual(listing.entries.map(x => x.name), ['folder', '.env', 'a.txt']);
    assert.equal(listing.entries[0].size, null);
    assert.equal(listing.entries[2].size, 5);
    assert.equal(listing.parent, null);
    assert.equal(files.list('folder').parent, '');
    assert.equal(files.content('a.txt').content, 'hello');
    assert.throws(() => files.content('linked/nested.txt'), { code: 'PATH_OUTSIDE_USER_DIRECTORY' });
    assert.throws(() => files.download('linked/nested.txt'), { code: 'PATH_OUTSIDE_USER_DIRECTORY' });
    for (const path of ['file:a.txt', 'https://example.com/a', '../escape']) {
      assert.throws(() => files.list(path), { code: 'PATH_OUTSIDE_USER_DIRECTORY' });
    }
    assert.throws(() => files.content('folder'), { code: 'INVALID_FILE_TYPE' });
    assert.throws(() => files.list('a.txt'), { code: 'INVALID_DIRECTORY' });
    assert.throws(() => files.content(''), { code: 'INVALID_INPUT' });
    (async () => {
      const { realpathSync, existsSync, readFileSync } = require('node:fs');
      const { join } = require('node:path');
      const root = realpathSync(process.env.INIT_CWD);
      const directory = join(root, 'users', '访客');
      const endpoint = 'http://localhost/api/me/files';
      const { GET: list, DELETE: remove } = require('./src/app/api/me/files/route.ts');
      const { POST } = require('./src/app/api/me/files/resolve/route.ts');
      const { GET: content } = require('./src/app/api/me/files/content/route.ts');
      const { GET: download } = require('./src/app/api/me/files/download/route.ts');
      const resolve = path => POST(new Request(endpoint + '/resolve', {
        method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify({ path }),
      }));
      const listed = await list(new Request(endpoint + '?path=folder')).json();
      assert.deepEqual(listed.data.entries.map(entry => entry.path), ['folder/main.go', 'folder/nested.txt']);
      const response = await resolve(join(directory, 'folder/main.go'));
      assert.equal(response.status, 200);
      const { data: target } = await response.json();
      assert.deepEqual(target, { path: 'folder/main.go', type: 'file' });
      const query = '?path=' + encodeURIComponent(target.path);
      assert.equal((await content(new Request(endpoint + '/content' + query)).json()).data.content, 'package main\\n');
      assert.equal(await download(new Request(endpoint + '/download' + query)).text(), 'package main\\n');
      assert.equal((await resolve(join(directory, 'linked/main.go'))).status, 403);
      assert.equal((await resolve(join(root, 'users/other/private.txt'))).status, 403);
      assert.equal((await resolve(join(directory, 'missing.txt'))).status, 404);

      const deleteFile = (path, type, origin = 'http://localhost') => remove(new Request(endpoint, {
        method: 'DELETE', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ path, type }),
      }));
      assert.equal((await deleteFile('a.txt', 'file', 'http://foreign')).status, 403);
      caller = 'admin';
      assert.equal((await deleteFile('a.txt', 'file')).status, 403);
      caller = '访客';
      for (const [path, type, status] of [
        ['', 'directory', 400], ['./', 'directory', 403], ['../other/private.txt', 'file', 403],
        [join(directory, 'a.txt'), 'file', 403], ['linked/main.go', 'file', 403], ['linked', 'directory', 403],
        ['folder', 'file', 409], ['missing.txt', 'file', 404], ['a.txt', 'other', 400],
      ]) assert.equal((await deleteFile(path, type)).status, status, path);
      assert.equal(files.content('a.txt').content, 'hello');
      assert.deepEqual((await (await deleteFile('a.txt', 'file')).json()).data, { deleted: true, path: 'a.txt' });
      assert.equal(existsSync(join(directory, 'a.txt')), false);
      assert.deepEqual((await (await deleteFile('folder', 'directory')).json()).data, { deleted: true, path: 'folder' });
      assert.equal(existsSync(join(directory, 'folder')), false);
      assert.equal(readFileSync(join(root, 'users/other/private.txt'), 'utf8'), 'private');
      assert.equal(readFileSync(join(directory, '.env'), 'utf8'), 'personal output');
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: join(__dirname, '..'), env: { ...process.env, INIT_CWD: root }, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
