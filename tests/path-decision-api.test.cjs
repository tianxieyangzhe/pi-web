require('./register.cjs');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rename, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createPathDecision } = require('../src/application/path-decision-service.ts');
const { nodePathIdentity } = require('../src/infrastructure/paths/path-identity.server.ts');

async function directories(t) {
  const temp = await mkdtemp(join(tmpdir(), 'pi-path-decision-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const project = join(temp, 'project');
  const other = join(temp, 'project-other');
  await mkdir(project);
  await mkdir(other);
  return { project, other };
}

test('path decision checks distinct paths in order and stops at the first failure', async t => {
  const { project, other } = await directories(t);
  const checks = [];
  const filesystem = {
    ...nodePathIdentity,
    async verify(...args) {
      checks.push(args[2]);
      return nodePathIdentity.verify(...args);
    },
  };
  const { decide } = await createPathDecision({ allowedRoots: [project] }, filesystem);
  assert.deepEqual(await decide([join(project, 'future', 'file.txt')]), { allowed: true });
  checks.length = 0;
  const allowed = join(project, 'report.txt');
  const denied = join(other, 'report.txt');
  const result = await decide([allowed, allowed, denied, 'relative']);
  assert.equal(result.code, 'PATH_DENIED');
  assert.equal(result.path, denied);
  assert.ok(result.description);
  assert.deepEqual(checks, [['report.txt']]);
  assert.equal((await decide([])).code, 'PATH_INPUT_INVALID');
  assert.equal((await decide(['relative'])).code, 'PATH_INVALID');
  assert.equal((await decide(Array(128).fill('a'.repeat(513)))).code, 'PATH_INPUT_INVALID');
});

test('path decision proves supported glob coverage and checks actual directory identity', async t => {
  const { project, other } = await directories(t);
  await mkdir(join(project, 'docs'));
  await writeFile(join(project, 'docs', 'file'), 'data');
  await symlink(other, join(project, 'docs', 'link'), 'dir');
  const rule = join(project, 'docs', '**', '*.doc?');
  const narrow = await createPathDecision({ allowedRoots: [rule] }, nodePathIdentity);
  assert.deepEqual(await narrow.decide([rule, join(project, 'docs', '.report.docx')]), { allowed: true });
  assert.equal((await narrow.decide([join(project, 'docs', '**')])).code, 'PATH_UNPROVABLE');
  assert.equal((await narrow.decide([join(project, 'docs', 'link', 'report.docx')])).code, 'PATH_DENIED');
  assert.equal((await narrow.decide([join(project, 'docs', 'file', 'report.docx')])).code, 'PATH_CHECK_UNAVAILABLE');

  const broad = await createPathDecision({ allowedRoots: [join(project, '**'), other] }, nodePathIdentity);
  assert.deepEqual(await broad.decide([rule, join(other, 'report.docx')]), { allowed: true });
  assert.equal((await broad.decide([join(project, 'docs', 'file', '*.txt')])).code, 'PATH_CHECK_UNAVAILABLE');
  await rename(project, `${project}-old`);
  await mkdir(project);
  assert.equal((await broad.decide([join(project, 'report.docx')])).code, 'PATH_CHECK_UNAVAILABLE');
  await assert.rejects(createPathDecision({ allowedRoots: [] }, nodePathIdentity), { code: 'PATH_RULES_UNAVAILABLE' });
});
