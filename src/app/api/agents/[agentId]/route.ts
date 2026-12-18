import {assertAdminActor} from '@/application/user-actor';
import {assertSameOrigin} from '@/infrastructure/auth/request-origin.server';
import {withUserRequest} from '@/application/user-actor';
import {services} from '@/bootstrap/composition-root.server';
import {DomainError} from '@/domain/errors';
import {exactFields} from '@/application/project-session-service';
import {dataResponse,errorResponse,jsonBody} from '@/shared/protocol/api';
export const runtime='nodejs';
type Context={params:Promise<{agentId:string}>};
export async function GET(request:Request,{params}:Context){try{return await withUserRequest(request,async()=>{assertAdminActor();const value=services.catalog.getAgent((await params).agentId);if(!value)throw new DomainError('NOT_FOUND','Agent不存在',404,true);return dataResponse(services.catalog.presentAgent(value),{headers:{'cache-control':'no-store'}});});}catch(error){return errorResponse(error);}}
export async function PATCH(request:Request,{params}:Context){try{assertSameOrigin(request);return await withUserRequest(request,async()=>{const body=await jsonBody(request,1048576);exactFields(body,['name','description','status','promptMode','basePrompt','projectIds']);if(!Object.keys(body).length)throw new DomainError('INVALID_INPUT','至少提供一项修改',400,true);return dataResponse(services.catalog.presentAgent(services.catalog.updateAgent((await params).agentId,{...body,writeETag:request.headers.get('if-match')})));});}catch(error){return errorResponse(error);}}
export async function DELETE(request:Request,{params}:Context){try{assertSameOrigin(request);return await withUserRequest(request,async()=>dataResponse(services.catalog.deleteAgent((await params).agentId,request.headers.get('if-match')??undefined)));}catch(error){return errorResponse(error);}}
