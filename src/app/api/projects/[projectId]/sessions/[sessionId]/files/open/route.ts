import { assertAdminActor, withUserRequest } from '@/application/user-actor';
import { projectSessionFiles } from '@/bootstrap/session-files.server';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { exactFields } from '@/application/project-session-service';
export const runtime='nodejs';
export async function POST(request:Request,{params}:{params:Promise<{projectId:string;sessionId:string;}>}){
  try{
    return await withUserRequest(request, async () => { assertAdminActor();
    exactFields(await jsonBody(request,65536,true),[]);
    const ids=await params;
    return dataResponse(await projectSessionFiles.open(ids.projectId,ids.sessionId,new URL(request.url).searchParams.get('path')),{headers:{'cache-control':'no-store'}});
    });
  }catch(error){const response=errorResponse(error);response.headers.set('cache-control','no-store');return response;}
}
