import { DomainError } from '@/domain/errors';
import { selectConfiguration } from '../pi/configuration-files.server';

export type UserSettings = { guestMode: boolean };
function configurationError(): never {
  throw new DomainError('USER_CONFIGURATION_ERROR', '请检查settings.json中的has_guest', 503, true);
}
export function loadUserSettings(root?: string, agentDir?: string): UserSettings {
  let value: Record<string, unknown>;
  try { value = selectConfiguration('settings.json', root, agentDir).value; }
  catch { return configurationError(); }
  if (value.has_guest !== undefined && typeof value.has_guest !== 'boolean') return configurationError();
  // Only the boolean is consumed. A leftover user_auth_secret is never read or validated.
  return { guestMode: value.has_guest === true };
}
let startupSettings: UserSettings | undefined;
export function getUserSettings(): UserSettings {
  return startupSettings ??= loadUserSettings();
}
