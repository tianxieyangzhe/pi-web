import {withUserRequest,assertAdminActor} from '@/application/user-actor';
import {assertSameOrigin} from '@/infrastructure/auth/request-origin.server';
import {dataResponse,errorResponse,jsonBody} from './api';
import {DomainError} from '@/domain/errors';
import type {createPromptSettingsService,PromptScope} from '@/application/prompt-settings-service';
export function createPromptSettingsApi(service:ReturnType<typeof createPromptSettingsService>){
 return async(request:Request,scope:PromptScope,segments:string[])=>{try{return await withUserRequest(request,async()=>{assertAdminActor();if(request.method!=='GET')assertSameOrigin(request);const [action,id,...rest]=segments;if(rest.length)throw new DomainError('NOT_FOUND','接口不存在',404,true);
  if(!action){if(request.method==='GET'){const query=new URL(request.url).searchParams;if([...query.keys()].some(k=>k!=='referenceAssistantId'))throw new DomainError('INVALID_INPUT','查询参数无效',400,true);const view=service.get(scope,query.get('referenceAssistantId')??undefined);return dataResponse(view,{headers:{etag:view.referenceToken}});}if(request.method==='PUT')return dataResponse(service.save(scope,await jsonBody(request,1048576)));}
  if(action==='preview'&&!id&&request.method==='POST')return dataResponse(await service.preview(scope,await jsonBody(request,1048576)));
  if(action==='generations'){if(!id){if(request.method==='GET')return dataResponse(service.list(scope));if(request.method==='POST')return dataResponse(service.start(scope,await jsonBody(request,1048576),request.headers.get('idempotency-key')??''),{status:202});}else{if(request.method==='GET')return dataResponse(service.generation(scope,id));if(request.method==='DELETE')return dataResponse(service.cancel(scope,id));}}
  throw new DomainError('NOT_FOUND','接口不存在',404,true);
 });}catch(error){return errorResponse(error);}};
}
