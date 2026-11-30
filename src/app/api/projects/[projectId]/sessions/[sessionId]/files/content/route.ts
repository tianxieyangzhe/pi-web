import { assertVisibleProject, withUserRequest } from '@/application/user-actor';
import { projectSessionFiles } from '@/bootstrap/session-files.server';
import { dataResponse, errorResponse } from '@/shared/protocol/api';

export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{projectId:string;sessionId:string}> }) {
  try {
    return await withUserRequest(request, async () => {
    const {projectId,sessionId}=await params; assertVisibleProject(projectId);
    const file=await projectSessionFiles.preview(projectId,sessionId,new URL(request.url).searchParams.get('path'));
    return dataResponse(file,{headers:{'cache-control':'no-store'}});
    });
  } catch(error) {const response=errorResponse(error);response.headers.set('cache-control','no-store');return response;}
}
