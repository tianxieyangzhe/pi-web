import type { AuthCredential, User, UserConfiguration } from '@/domain/user';

export interface UserRepository {
  assertAvailable(): void;
  available(): boolean;
  get(id: string): User | null;
  byName(name: string): User | null;
  list(): User[];
  // The callback is synchronous; filesystem, password hashing and model work stay outside it.
  transaction<T>(action: () => T): T;
  insert(user: User): void;
  delete(id: string, name: string, revision: number): void;
  update(id: string, revision: number, configuration: UserConfiguration, passwordHash?: string): User;
  setOnline(id: string, revision: number, ip: string | null): void;
  clearLoginIp(id: string): void;
  setOffline(id: string): void;
  onlineGuest(): User | null;
  resetOnline(): void;
  validateResources(configuration: UserConfiguration, exceptId?: string): void;
}
export interface UserPasswords {
  hash(password: string): Promise<string>;
  verify(password: string, hash: string | null): Promise<boolean>;
}
export interface UserCredentials {
  create(user: User, clientId?: string): AuthCredential;
  encode(credential: AuthCredential): string;
  decode(cookie: string | null): AuthCredential | null;
}
export interface UserActivities {
  // Cancel first without waiting for the Session execution lock. Resolve only after all
  // registered tasks, downloads, leases and file commits have stopped. May be retried.
  stop(userId: string): Promise<void>;
}
