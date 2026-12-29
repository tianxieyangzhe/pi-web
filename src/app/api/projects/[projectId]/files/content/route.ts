import { assertVisibleProject, withUserRequest } from "@/application/user-actor";
import { projectFileService } from "@/bootstrap/project-files.server";
import { dataResponse, errorResponse } from "@/shared/protocol/api";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    return await withUserRequest(request, async () => {
      const projectId = (await params).projectId; assertVisibleProject(projectId);
      const query = new URL(request.url).searchParams;
      const read = query.get('target') === 'link' ? projectFileService.link : projectFileService.read;
      return dataResponse(read(projectId, query.get('path')), {headers:{"cache-control":"no-store"}});
    });
  } catch (error) { const response=errorResponse(error);response.headers.set("cache-control","no-store");return response; }
}
