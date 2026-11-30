export type DirectoryIdentity = { dev: string; ino: string };
export type UserDeleteMarker = {
  version: 1; deleteId: string; userId: string; name: string; revision: number;
  rootIdentity: DirectoryIdentity; directoryIdentity: DirectoryIdentity;
};
export interface UserDeletionStore {
  available(): boolean;
  records(): UserDeleteMarker[];
  prepare(user: { id: string; name: string; revision: number }): UserDeleteMarker;
  locations(marker: UserDeleteMarker): { original: boolean; staged: boolean };
  stage(marker: UserDeleteMarker): void;
  restore(marker: UserDeleteMarker): void;
  clean(marker: UserDeleteMarker): void;
  finish(marker: UserDeleteMarker): void;
}
