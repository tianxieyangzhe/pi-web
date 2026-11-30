import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@/domain/errors';
import { userName } from '@/domain/user';
import type { DirectoryIdentity, UserDeleteMarker, UserDeletionStore } from '@/application/ports/user-deletion';

const prefix = '.user-delete-';
const unknown = (): never => { throw new DomainError('USER_DELETE_UNKNOWN', '访客删除状态或目录身份无法确认，已保留现状，请核对后重试', 409, true); };
const identity = (stat: fs.BigIntStats): DirectoryIdentity => ({ dev: String(stat.dev), ino: String(stat.ino) });
const matches = (stat: fs.BigIntStats, expected: DirectoryIdentity) => stat.isDirectory() && !stat.isSymbolicLink() && String(stat.dev) === expected.dev && String(stat.ino) === expected.ino;
function entry(path: string) { try { return fs.lstatSync(path, { bigint: true }); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; } }
function syncDirectory(path: string) { const fd = fs.openSync(path, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function validIdentity(value: unknown): value is DirectoryIdentity {
  if (!value || typeof value !== 'object') return false;
  const id = value as DirectoryIdentity; return typeof id.dev === 'string' && /^\d+$/.test(id.dev) && typeof id.ino === 'string' && /^\d+$/.test(id.ino);
}
export function createUserDeletionStore(runtimeRoot: string): UserDeletionStore {
  const configured = path.resolve(runtimeRoot);
  let pinned: { root: string; runtime: DirectoryIdentity; users: DirectoryIdentity } | undefined;
  function root(required = true): string | null {
    const configuredEntry = entry(configured);
    if (!configuredEntry?.isDirectory() || configuredEntry.isSymbolicLink()) return unknown();
    const actual = fs.realpathSync(configured), users = path.join(actual, 'users');
    const parent = entry(users);
    if (!parent && !required) return null;
    if (!parent?.isDirectory() || parent.isSymbolicLink() || fs.realpathSync(users) !== users) return unknown();
    if (pinned && (pinned.root !== actual || !matches(configuredEntry, pinned.runtime) || !matches(parent, pinned.users))) return unknown();
    pinned ??= { root: actual, runtime: identity(configuredEntry), users: identity(parent) };
    return users;
  }
  const paths = (marker: UserDeleteMarker) => {
    const users = root()!;
    if (!matches(fs.lstatSync(users, { bigint: true }), marker.rootIdentity)) return unknown();
    return { users, original: path.join(users, marker.name), staged: path.join(users, `${prefix}${marker.deleteId}.dir`), marker: path.join(users, `${prefix}${marker.deleteId}.json`) };
  };
  function verifyDirectory(file: string, expected: DirectoryIdentity) { const stat = entry(file); if (!stat || !matches(stat, expected) || fs.realpathSync(file) !== file) return unknown(); }
  function parse(text: string): unknown { try { return JSON.parse(text); } catch { return unknown(); } }
  function validate(value: unknown, filename: string): UserDeleteMarker {
    const marker = value as UserDeleteMarker;
    if (!marker || marker.version !== 1 || !/^[a-f0-9-]{36}$/.test(marker.deleteId) || filename !== `${prefix}${marker.deleteId}.json` ||
      typeof marker.userId !== 'string' || !marker.userId || marker.userId === 'admin' || marker.userId.length > 128 ||
      typeof marker.name !== 'string' || !Number.isSafeInteger(marker.revision) || marker.revision < 1 || !validIdentity(marker.rootIdentity) || !validIdentity(marker.directoryIdentity)) return unknown();
    try { if (userName(marker.name) !== marker.name) return unknown(); } catch { return unknown(); }
    return marker;
  }
  function assertMarker(marker: UserDeleteMarker) {
    const location = paths(marker), stat = entry(location.marker);
    if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > BigInt(16384)) return unknown();
    const fd = fs.openSync(location.marker, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(fd, { bigint: true });
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size > BigInt(16384)) return unknown();
      const actual = validate(parse(fs.readFileSync(fd, 'utf8')), path.basename(location.marker));
      if (JSON.stringify(actual) !== JSON.stringify(marker)) return unknown();
    } finally { fs.closeSync(fd); }
    return location;
  }
  const store: UserDeletionStore = {
    available: () => process.platform !== 'win32',
    records() {
      const users = root(false); if (!users) return [];
      const entries = fs.readdirSync(users).filter(name => name.toLowerCase().startsWith(prefix));
      if (entries.length > 2000) return unknown();
      const records: UserDeleteMarker[] = [];
      for (const name of entries.filter(name => name.endsWith('.json'))) {
        const file = path.join(users, name), stat = entry(file);
        if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > BigInt(16384)) return unknown();
        const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
          const opened = fs.fstatSync(fd, { bigint: true });
          if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size > BigInt(16384)) return unknown();
          const marker = validate(parse(fs.readFileSync(fd, 'utf8')), name);
          assertMarker(marker); records.push(marker);
        } finally { fs.closeSync(fd); }
      }
      const known = new Set(records.flatMap(marker => [`${prefix}${marker.deleteId}.json`, `${prefix}${marker.deleteId}.dir`]));
      if (entries.some(name => !known.has(name))) return unknown();
      return records;
    },
    prepare(user) {
      if (!store.available()) throw new DomainError('USER_DELETE_UNAVAILABLE', '当前平台尚未支持耐久访客删除', 503, true);
      if (userName(user.name) !== user.name) return unknown();
      const users = root()!, original = path.join(users, user.name), stat = entry(original);
      if (!stat?.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(original) !== original) throw new DomainError('USER_DIRECTORY_UNAVAILABLE', '访客个人目录缺失或身份无法确认，未删除任何记录', 409, true);
      const marker: UserDeleteMarker = { version: 1, deleteId: randomUUID(), userId: user.id, name: user.name, revision: user.revision, rootIdentity: identity(fs.lstatSync(users, { bigint: true })), directoryIdentity: identity(stat) };
      const file = path.join(users, `${prefix}${marker.deleteId}.json`);
      try {
        const fd = fs.openSync(file, 'wx', 0o600);
        try { fs.writeFileSync(fd, JSON.stringify(marker)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        syncDirectory(users); assertMarker(marker); return marker;
      } catch { return unknown(); }
    },
    locations(marker) {
      const p = assertMarker(marker), original = entry(p.original), staged = entry(p.staged);
      if (original) verifyDirectory(p.original, marker.directoryIdentity);
      if (staged) verifyDirectory(p.staged, marker.directoryIdentity);
      return { original: !!original, staged: !!staged };
    },
    stage(marker) {
      const p = assertMarker(marker);
      verifyDirectory(p.original, marker.directoryIdentity); if (entry(p.staged)) return unknown();
      fs.renameSync(p.original, p.staged); verifyDirectory(p.staged, marker.directoryIdentity); syncDirectory(p.users);
    },
    restore(marker) {
      const p = assertMarker(marker);
      verifyDirectory(p.staged, marker.directoryIdentity); if (entry(p.original)) return unknown();
      fs.renameSync(p.staged, p.original); verifyDirectory(p.original, marker.directoryIdentity); syncDirectory(p.users);
    },
    clean(marker) {
      const p = assertMarker(marker);
      if (entry(p.original)) return unknown();
      if (!entry(p.staged)) return;
      verifyDirectory(p.staged, marker.directoryIdentity);
      // Never use an unrestricted recursive rm or follow a link. Each operation
      // pins its parent directory identity; only this marker's staged tree is touched.
      function erase(file: string, guard: () => void) {
        guard(); const stat = entry(file); if (!stat) return;
        if (stat.isSymbolicLink() || !stat.isDirectory()) { guard(); fs.unlinkSync(file); return; }
        const expected = identity(stat);
        const verify = () => { guard(); verifyDirectory(file, expected); };
        verify();
        for (const name of fs.readdirSync(file)) erase(path.join(file, name), verify);
        verify(); fs.rmdirSync(file);
      }
      erase(p.staged, () => { assertMarker(marker); if (entry(p.original)) return unknown(); });
      syncDirectory(p.users);
    },
    finish(marker) { const p = assertMarker(marker); if (entry(p.staged)) return unknown(); fs.unlinkSync(p.marker); syncDirectory(p.users); },
  };
  return store;
}
