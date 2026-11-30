import {assertAdminActor,assertVisibleProject,withUserRequest} from '@/application/user-actor';
import {projectRulesService} from '@/bootstrap/project-rules.server';
import {createProjectRulesApi} from '@/shared/protocol/project-rules-api.server';
import {errorResponse} from '@/shared/protocol/api';
export const runtime='nodejs';
const handle=createProjectRulesApi(projectRulesService);
async function route(request:Request,{params}:{params:Promise<{projectId:string}>}){try{return await withUserRequest(request,async()=>{if(request.method!=='GET')assertAdminActor();const projectId=(await params).projectId;assertVisibleProject(projectId);return handle(request,{scope:'project',projectId});});}catch(error){return errorResponse(error);}}
export {route as GET,route as PUT,route as POST,route as PATCH};
