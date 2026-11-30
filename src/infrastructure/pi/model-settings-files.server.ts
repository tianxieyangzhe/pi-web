import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, lstatSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { configurationSnapshot, type ConfigurationName } from './configuration-files.server';

const state = globalThis as typeof globalThis & { __modelSettingsRevisionKey?: Buffer };
const revisionKey = state.__modelSettingsRevisionKey ??= randomBytes(32);
export function configurationRevision(snapshot: ReturnType<typeof configurationSnapshot>) {
  return `"${createHmac('sha256', revisionKey).update(JSON.stringify([snapshot.directory, snapshot.source, snapshot.models.text, snapshot.settings.text])).digest('hex')}"`;
}
export function configurationConflict(): never {
  throw new DomainError('VERSION_CONFLICT', '配置文件已变化，请重新加载后再保存', 409, true);
}
function writeError(): never {
  throw new DomainError('MODEL_CONFIGURATION_WRITE_FAILED', '无法写入所选目录的配置文件，请检查文件类型和目录权限', 409, true);
}
export function stageConfiguration(directory: string, name: ConfigurationName, value: Record<string, unknown>) {
  let root: string;
  try { root = realpathSync(directory); } catch { return writeError(); }
  const identity = lstatSync(root);
  const destination = path.join(root, name);
  const temporary = path.join(root, `.model-settings-${randomUUID()}.json`);
  let staged = false;
  const discard = () => { if (staged) { unlinkSync(temporary); staged = false; } };
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    staged = true;
    try { writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fsyncSync(fd); }
    finally { closeSync(fd); }
  } catch {
    discard();
    return writeError();
  }
  return {
    temporary, discard,
    commit() {
      try {
        const current = lstatSync(realpathSync(directory));
        if (current.dev !== identity.dev || current.ino !== identity.ino) configurationConflict();
        const target = lstatSync(destination, { throwIfNoEntry: false });
        if (target && !target.isFile()) return writeError();
        renameSync(temporary, destination);
        staged = false;
      } catch (error) {
        if (error instanceof DomainError) throw error;
        return writeError();
      }
    },
  };
}
