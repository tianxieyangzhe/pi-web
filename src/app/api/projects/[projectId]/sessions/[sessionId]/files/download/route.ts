import { assertVisibleProject, withUserRequest } from '@/application/user-actor';
import { projectSessionFiles } from '@/bootstrap/session-files.server';
import { errorResponse } from '@/shared/protocol/api';
import { fileDownloadResponse } from '@/shared/protocol/file-download-response.server';

export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{projectId:string;sessionId:string}> }) {
  try {
    return await withUserRequest(request, async () => {
    const {projectId,sessionId}=await params; assertVisibleProject(projectId);
    const file=await projectSessionFiles.download(projectId,sessionId,new URL(request.url).searchParams.get('path'));
    return fileDownloadResponse(file);
    });
  } catch(error) {const response=errorResponse(error);response.headers.set('cache-control','no-store');return response;}
}
