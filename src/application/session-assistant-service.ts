import {DomainError} from '@/domain/errors';
import {currentConfiguration} from '@/domain/assistant';
import type {Agent} from '@/domain/models';
import type {PiRuntimePort, SessionRuntimeInput} from './ports/pi-runtime';
import type {AssistantIdentity,SessionAssistantStore,SessionAssistantAccess} from './ports/session-assistant';
export function switchSessionAssistant(access:SessionAssistantAccess, runtime:PiRuntimePort, identity:AssistantIdentity,
 body:Record<string,unknown>, etag:string, readInput:()=>SessionRuntimeInput) {
 const handle = runtime.getHandle(identity.sessionId);
 if(handle && runtime.isBusy?.(handle)) throw new DomainError('SESSION_BUSY','会话正在运行或切换',409,true);
 if(handle && !runtime.setAssistant) throw new DomainError('SERVICE_RESTART_REQUIRED','助手服务需要重新加载',503,true);
 // Prepare against the uncommitted selection. Publish to Pi only after commit succeeds.
 let input:SessionRuntimeInput | undefined;
 const result = access.write(identity,body,etag,()=>{ input = readInput(); });
 if(handle && input) runtime.setAssistant!(handle,input.session.assistantConfiguration,input.assistantContext);
 return result;
}

export function createSessionAssistantAccess(store:SessionAssistantStore,find:(id:string)=>Agent|null):SessionAssistantAccess{
 return {read:identity=>store.read(identity),resolve(identity,requireActive=true){const view=store.read(identity),agent=find(view.assistantId);if(!agent||requireActive&&agent.status!=='active')throw new DomainError('ASSISTANT_UNAVAILABLE','助手不可用，请切换助手',409,true);return currentConfiguration(agent);},write(identity,body,etag,afterUpdate){if(Object.keys(body).some(k=>k!=='assistantId')||typeof body.assistantId!=='string'||!body.assistantId)throw new DomainError('INVALID_INPUT','请选择助手身份',400,true);return store.write(identity,body.assistantId,etag,afterUpdate);}};
}
