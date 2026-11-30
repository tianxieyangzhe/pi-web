import { assertVisibleProject, withUserRequest } from "@/application/user-actor";
import { projectFiles } from "@/infrastructure/projects/project-files.server";
import { dataResponse, errorResponse } from "@/shared/protocol/api";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    return await withUserRequest(request, async () => {
      const projectId = (await params).projectId; assertVisibleProject(projectId);
      return dataResponse(projectFiles.list(projectId, new URL(request.url).searchParams.get("path") ?? ""));
    });
  }
  catch (error) { return errorResponse(error); }
}
