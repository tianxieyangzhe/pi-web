import {DomainError} from '@/domain/errors';
import {currentConfiguration} from '@/domain/assistant';
import type {Agent} from '@/domain/models';
import type {SessionAssistantStore,SessionAssistantAccess} from './ports/session-assistant';
export function createSessionAssistantAccess(store:SessionAssistantStore,find:(id:string)=>Agent|null):SessionAssistantAccess{
 return {read:identity=>store.read(identity),resolve(identity,requireActive=true){const view=store.read(identity),agent=find(view.assistantId);if(!agent||requireActive&&agent.status!=='active')throw new DomainError('ASSISTANT_UNAVAILABLE','助手不可用，请切换助手',409,true);return currentConfiguration(agent);},write(identity,body,etag){if(Object.keys(body).some(k=>k!=='assistantId')||typeof body.assistantId!=='string'||!body.assistantId)throw new DomainError('INVALID_INPUT','请选择助手身份',400,true);return store.write(identity,body.assistantId,etag);}};
}
