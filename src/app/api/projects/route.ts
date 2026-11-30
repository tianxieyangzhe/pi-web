import {assertAdminActor,withUserRequest} from '@/application/user-actor';
import {services} from '@/bootstrap/composition-root.server';
import {dataResponse,errorResponse,jsonBody} from '@/shared/protocol/api';
export const runtime='nodejs';
export function GET(request:Request){try{return withUserRequest(request,()=>dataResponse(services.catalog.listProjects(),{headers:{'cache-control':'no-store'}}));}catch(error){return errorResponse(error);}}
export async function POST(request:Request){try{return await withUserRequest(request,async()=>{assertAdminActor();return dataResponse(services.catalog.presentProject(services.catalog.createProject(await jsonBody(request))),{status:201});});}catch(error){return errorResponse(error);}}
