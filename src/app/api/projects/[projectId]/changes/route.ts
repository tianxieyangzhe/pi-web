import { assertAdminActor, withUserRequest } from "@/application/user-actor";
import { projectFiles } from "@/infrastructure/projects/project-files.server";
import { dataResponse, errorResponse } from "@/shared/protocol/api";

export const runtime = "nodejs";
type Context = { params: Promise<{ projectId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try { return await withUserRequest(_request, async () => { assertAdminActor(); return dataResponse(projectFiles.changes((await params).projectId)); }); }
  catch (error) { return errorResponse(error); }
}
