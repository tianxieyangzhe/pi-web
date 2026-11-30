import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { applicationConfigRoot } from '../application-config-root';

export type ConfigurationSource = 'local' | 'global' | 'native';
export type ConfigurationName = 'models.json' | 'settings.json';
export const globalConfigurationRoot = path.join(homedir(), '.pi', 'agent');
const names: ConfigurationName[] = ['models.json', 'settings.json'];
function missing(error: unknown) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
function configurationError(name: ConfigurationName): never {
  throw new DomainError('MODEL_CONFIGURATION_ERROR', `无法读取有效的 ${name}，请检查所选配置目录`, 503, true);
}
function exists(directory: string, name: ConfigurationName) {
  try { lstatSync(path.join(directory, name)); return true; }
  catch (error) { if (missing(error)) return false; return configurationError(name); }
}
export function configurationLocation(root = applicationConfigRoot, agentDir = globalConfigurationRoot): { directory: string; source: ConfigurationSource } {
  if (names.some(name => exists(root, name))) return { directory: root, source: 'local' };
  if (names.some(name => exists(agentDir, name))) return { directory: agentDir, source: 'global' };
  return { directory: root, source: 'native' };
}
export function readConfiguration(name: ConfigurationName, location: ReturnType<typeof configurationLocation>) {
  const file = path.join(location.directory, name);
  try {
    if (!exists(location.directory, name)) return { path: null, source: location.source, value: {} as Record<string, unknown>, text: null };
    // A missing symlink target is a broken configuration, not a missing entry.
    const text = readFileSync(file, 'utf8');
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return configurationError(name);
    return { path: file, source: location.source, value: value as Record<string, unknown>, text };
  } catch { return configurationError(name); }
}
export function selectConfiguration(name: ConfigurationName, root = applicationConfigRoot, agentDir = globalConfigurationRoot) {
  return readConfiguration(name, configurationLocation(root, agentDir));
}
export function configurationSnapshot(root = applicationConfigRoot, agentDir = globalConfigurationRoot) {
  const location = configurationLocation(root, agentDir);
  return { ...location, models: readConfiguration('models.json', location), settings: readConfiguration('settings.json', location) };
}
