#!/usr/bin/env node
'use strict';
// Explicit additive upgrade only. Never imported by application startup.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const query = "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name";
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? { integer: String(item) } : item);
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const normalize = rows => rows.map(row => ({ ...row, sql: (row.sql || '').replace(/^CREATE TABLE "([A-Za-z_][A-Za-z0-9_]*)"/, 'CREATE TABLE $1').replace(/\s+/g, ' ').trim() }));
function schemas() {
  const root = path.resolve(__dirname, '..');
  const directory = fs.existsSync(path.join(root, 'runtime/database')) ? path.join(root, 'runtime/database') : path.join(root, 'src/infrastructure/database');
  const read = name => fs.readFileSync(path.join(directory, name), 'utf8');
  const core = ['core-schema.sql', 'role-schema.sql', 'workspace-schema.sql'].map(read).join('\n');
  return { baselines: [core, core + read('image-schema.sql'), core + read('image-schema-v1.sql')], users: read('users-schema.sql'), guest: read('guest-sessions-schema.sql') };
}
function schemaObjects(ddl) {
  const expected = new Database(':memory:');
  try { expected.exec(ddl); return normalize(expected.prepare(query).all()); }
  finally { expected.close(); }
}
function assertPath(filename) {
  for (let current = filename;; current = path.dirname(current)) {
    if (fs.lstatSync(current).isSymbolicLink()) throw Error('Symlink rejected: ' + current);
    if (current === path.dirname(current)) break;
  }
  if (!fs.statSync(filename).isFile()) throw Error('Database must be an existing regular file');
}
function healthy(db) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) throw Error('Integrity or foreign key check failed');
}
function noConnections(filename) {
  const files = [filename, filename + '-wal', filename + '-shm'].filter(file => fs.existsSync(file));
  const result = spawnSync('lsof', ['-F', 'p', '--', ...files], { encoding: 'utf8' });
  if (result.error || ![0, 1].includes(result.status) || result.stderr.trim()) throw Error('Cannot verify database connections: ' + (result.error?.message || result.stderr));
  const pids = [...new Set(result.stdout.split('\n').filter(line => /^p\d+$/.test(line)).map(line => Number(line.slice(1))))].filter(pid => pid !== process.pid);
  if (pids.length) throw Error('Database is open in process(es): ' + pids.join(', ') + '. Release connections before migration; no service was stopped.');
}
function snapshot(db, preservedOnly = false) {
  const schema = db.prepare(query).all().filter(row => !preservedOnly || row.tbl_name !== 'guest_sessions' && !row.name.startsWith('guest_sessions_'));
  const tables = schema.filter(row => row.type === 'table').map(row => row.name);
  const rows = Object.fromEntries(tables.map(name => {
    const values = db.prepare('SELECT * FROM ' + quote(name)).safeIntegers().raw().all().map(json).sort();
    return [name, { count: values.length, sha256: digest(json(values)) }];
  }));
  return { schemaSha256: digest(json(schema)), rows, sha256: digest(json({ schema, rows })) };
}
function inspect(db, ddl) {
  const actual = normalize(db.prepare(query).all());
  const original = actual.filter(row => row.tbl_name !== 'guest_sessions' && !row.name.startsWith('guest_sessions_'));
  if (!ddl.baselines.some(baseline => json(original) === json(schemaObjects(baseline + ddl.users)))) throw Error('Unknown business/users schema; migration refused');
  if (!db.prepare("SELECT id FROM users WHERE id='admin' AND name='admin'").get()) throw Error('Fixed admin row missing');
  const guest = actual.filter(row => row.tbl_name === 'guest_sessions' || row.name.startsWith('guest_sessions_'));
  if (!guest.length) return 'requires_explicit_guest_sessions_upgrade';
  const expected = schemaObjects(ddl.baselines[0] + ddl.users + ddl.guest).filter(row => row.tbl_name === 'guest_sessions' || row.name.startsWith('guest_sessions_'));
  if (json(guest) !== json(expected)) throw Error('Existing guest_sessions schema is incompatible; migration refused');
  return 'current';
}
function plan(filename) {
  filename = path.resolve(filename); assertPath(filename);
  const ddl = schemas();
  const db = new Database(filename, { readonly: true, fileMustExist: true });
  let details;
  try {
    db.pragma('query_only=ON'); healthy(db);
    const status = inspect(db, ddl);
    const source = snapshot(db);
    details = { version: 1, filename, status, source, guestDdlSha256: digest(ddl.guest),
      addedTables: status === 'current' ? [] : ['guest_sessions'], retainedTables: Object.keys(source.rows),
      historicalResourcesAssigned: false, userDirectoriesCreated: false };
  } finally { db.close(); }
  return { ...details, planSha256: digest(json(details)), migrationExecuted: false };
}
function flush(filename) {
  const fd = fs.openSync(filename, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function manifest(directory, name, value) {
  const filename = path.join(directory, name);
  fs.writeFileSync(filename, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o400 });
  flush(filename); flush(directory);
}
async function execute(filename, planSha256) {
  filename = path.resolve(filename); assertPath(filename); noConnections(filename);
  const initial = plan(filename);
  if (initial.planSha256 !== planSha256) throw Error('Plan is stale; run read-only inspection again');
  if (initial.status === 'current') return initial;
  const lock = filename + '.guest-sessions-upgrade.lock';
  fs.mkdirSync(lock, { mode: 0o700 });
  let source, db, backupDirectory;
  try {
    noConnections(filename);
    source = new Database(filename, { readonly: true, fileMustExist: true });
    healthy(source);
    if (snapshot(source).sha256 !== initial.source.sha256) throw Error('Source changed before backup');
    backupDirectory = filename + '.guest-sessions-upgrade-' + crypto.randomUUID();
    fs.mkdirSync(backupDirectory, { mode: 0o700 });
    const backupFile = path.join(backupDirectory, 'before.sqlite');
    await source.backup(backupFile);
    source.close(); source = null;
    const backup = new Database(backupFile, { fileMustExist: true });
    try {
      backup.pragma('journal_mode=DELETE'); healthy(backup);
      if (snapshot(backup).sha256 !== initial.source.sha256) throw Error('Backup does not match inspected source');
    } finally { backup.close(); }
    fs.chmodSync(backupFile, 0o400); flush(backupFile);
    const backupSha256 = digest(fs.readFileSync(backupFile));
    manifest(backupDirectory, 'manifest.json', { ...initial, backupSha256, backedUpAt: new Date().toISOString() });
    flush(path.dirname(backupDirectory));
    noConnections(filename);
    const ddl = schemas();
    if (digest(ddl.guest) !== initial.guestDdlSha256) throw Error('Guest sessions DDL changed');
    db = new Database(filename, { fileMustExist: true, timeout: 0 });
    db.pragma('foreign_keys=ON'); db.exec('BEGIN EXCLUSIVE');
    noConnections(filename); healthy(db);
    if (snapshot(db).sha256 !== initial.source.sha256 || inspect(db, ddl) !== initial.status) throw Error('Source changed after inspection');
    db.exec(ddl.guest);
    if (inspect(db, ddl) !== 'current') throw Error('Target guest_sessions schema mismatch');
    if (snapshot(db, true).sha256 !== initial.source.sha256) throw Error('Original schema or rows changed');
    healthy(db); noConnections(filename); db.exec('COMMIT');
    db.close(); db = null;
    const result = { status: 'migrated', filename, planSha256, backupDirectory, backupSha256,
      preservedRowCounts: Object.fromEntries(Object.entries(initial.source.rows).map(([name, value]) => [name, value.count])),
      addedTables: ['guest_sessions'], guestSessions: 0, historicalResourcesAssigned: false, userDirectoriesCreated: false,
      integrityCheck: 'ok', foreignKeyErrors: 0, migrationExecuted: true };
    manifest(backupDirectory, 'result.json', { ...result, completedAt: new Date().toISOString() });
    return result;
  } catch (error) {
    if (db?.inTransaction) db.exec('ROLLBACK');
    if (backupDirectory) error.message += ' Backup/evidence retained at ' + backupDirectory;
    throw error;
  } finally { source?.close(); db?.close(); fs.rmdirSync(lock); }
}
if (require.main === module) {
  const args = process.argv.slice(2);
  const filename = args[0] || path.resolve('.data/ai-workspace-v5.sqlite');
  const valid = !filename.startsWith('--') && (args.length <= 1 || args.length === 4 && args[1] === '--execute' && args[2] === '--plan-sha256' && /^[a-f0-9]{64}$/.test(args[3]));
  if (!valid) { console.error('Usage: node scripts/upgrade-guest-sessions-schema.cjs [database-file] [--execute --plan-sha256 HASH]'); process.exitCode = 1; }
  else Promise.resolve().then(() => args.length === 4 ? execute(filename, args[3]) : plan(filename)).then(value => console.log(JSON.stringify(value, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { plan, execute };
