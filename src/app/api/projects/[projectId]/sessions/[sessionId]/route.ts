import { withUserRequest } from '@/application/user-actor';
import { services } from '@/bootstrap/composition-root.server';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { exactKeys } from '@/domain/workspace';

export const runtime = 'nodejs';
export async function GET(request:Request,{params}:{params:Promise<{projectId:string;sessionId:string}>}){try{return await withUserRequest(request,async()=>{const {projectId,sessionId}=await params;return dataResponse(services.projectSessions.summary(projectId,sessionId));});}catch(error){return errorResponse(error);}}
export async function DELETE(request: Request, { params }: { params: Promise<{ projectId: string; sessionId: string }> }) {
  try { return await withUserRequest(request, async () => {
    const { projectId, sessionId } = await params;
    exactKeys(await jsonBody(request, 65536, true), []);
    return dataResponse(await services.sessionTools.delete(projectId, sessionId), { headers: { 'cache-control': 'no-store' } });
  }); } catch (error) { return errorResponse(error); }
}
