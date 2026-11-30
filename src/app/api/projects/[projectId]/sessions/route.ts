import { withUserRequest } from "@/application/user-actor";
import { services } from "@/bootstrap/composition-root.server";
import { dataResponse, errorResponse, jsonBody } from "@/shared/protocol/api";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try { return await withUserRequest(request, async () => dataResponse(services.projectSessions.list((await params).projectId))); }
  catch (error) { return errorResponse(error); }
}

export async function POST(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try { return await withUserRequest(request, async () => { const { projectId } = await params; return dataResponse(services.projectSessions.create(projectId, await jsonBody(request), request.headers.get("idempotency-key") ?? ""), { status: 201 }); }); }
  catch (error) { return errorResponse(error); }
}
