import type {AssistantConfiguration} from '@/domain/models';
export type AssistantIdentity={scope:'project'|'workspace';ownerId:string;sessionId:string};
export type AssistantSelection={assistantId:string;name:string;available:boolean;writeETag:string};
export interface SessionAssistantStore {
 read(identity:AssistantIdentity):AssistantSelection;
 write(identity:AssistantIdentity,assistantId:string,etag:string,afterUpdate?:()=>void):AssistantSelection;
}
export interface SessionAssistantAccess {
 read(identity:AssistantIdentity):AssistantSelection;
 resolve(identity:AssistantIdentity,requireActive?:boolean):AssistantConfiguration;
 write(identity:AssistantIdentity,body:Record<string,unknown>,etag:string,afterUpdate?:()=>void):AssistantSelection;
}
