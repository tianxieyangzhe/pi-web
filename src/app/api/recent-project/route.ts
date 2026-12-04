import {withUserRequest} from '@/application/user-actor';
import {recentProjectService} from '@/bootstrap/recent-project.server';
import {assertSameOrigin} from '@/infrastructure/auth/request-origin.server';
import {exactFields} from '@/application/project-session-service';
import {dataResponse,errorResponse,jsonBody} from '@/shared/protocol/api';
export const runtime='nodejs';
export async function POST(request:Request){
 try{return await withUserRequest(request,async()=>{assertSameOrigin(request);exactFields(await jsonBody(request,65536,true),[]);return dataResponse(recentProjectService.prepare());});}
 catch(error){return errorResponse(error);}
}
