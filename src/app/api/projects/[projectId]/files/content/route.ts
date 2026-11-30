import { assertVisibleProject, withUserRequest } from "@/application/user-actor";
import { projectFileService } from "@/bootstrap/project-files.server";
import { dataResponse, errorResponse } from "@/shared/protocol/api";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    return await withUserRequest(request, async () => {
      const projectId = (await params).projectId; assertVisibleProject(projectId);
      return dataResponse(projectFileService.read(projectId, new URL(request.url).searchParams.get("path")), {headers:{"cache-control":"no-store"}});
    });
  } catch (error) { const response=errorResponse(error);response.headers.set("cache-control","no-store");return response; }
}
