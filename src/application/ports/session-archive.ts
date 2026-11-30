export type SessionArchiveIdentity={scope:'project'|'workspace';ownerId:string;sessionId:string;userId:string|null};
export interface SessionArchiveStore {
  get(identity:SessionArchiveIdentity):boolean;
  set(identity:SessionArchiveIdentity,archived:boolean):void;
}
