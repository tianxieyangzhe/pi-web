import {assertAdminActor,withUserRequest} from '@/application/user-actor';
import {generationSkills} from '@/infrastructure/agents/generation-skills.server';
import {dataResponse,errorResponse} from '@/shared/protocol/api';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){try{return withUserRequest(request,()=>{assertAdminActor();return dataResponse(generationSkills.list());});}catch(error){return errorResponse(error);}}
