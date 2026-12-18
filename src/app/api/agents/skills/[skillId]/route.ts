import { assertAdminActor, withUserRequest } from '@/application/user-actor';
import {generationSkills} from '@/infrastructure/agents/generation-skills.server';
import { dataResponse, errorResponse } from '@/shared/protocol/api';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(_request:Request,{params}:{params:Promise<{skillId:string}>}) {
  try{return await withUserRequest(_request,async()=>{assertAdminActor();return dataResponse(generationSkills.read((await params).skillId));});}
  catch(error){return errorResponse(error);}
}
