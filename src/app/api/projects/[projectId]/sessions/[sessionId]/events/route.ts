import { bindIdentity, currentIdentity, withUserRequest } from "@/application/user-actor";
import { DomainError } from "@/domain/errors";
import { errorResponse } from "@/shared/protocol/api";
import { sessionEventResponse } from "@/shared/protocol/session-event-response.server";

export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string; sessionId: string }> }) {
  try { return await withUserRequest(request, async () => {
    const identity = currentIdentity();
    const { projectId, sessionId } = await params;
    const { services } = await import("@/bootstrap/composition-root.server");
    bindIdentity(identity, () => services.projectSessions.get(projectId, sessionId));
    if (!services.execution.events) throw new DomainError("SESSION_SUBSCRIPTION_RESTART_REQUIRED", "服务尚未加载会话订阅，请重新启动服务", 503, true);
    const leaseId = new URL(request.url).searchParams.get("leaseId") ?? "";
    services.execution.assertLease(sessionId, leaseId);
    return sessionEventResponse(request, services.execution.events, sessionId, leaseId);
  }); } catch (error) { const response = errorResponse(error); response.headers.set("cache-control", "no-store"); return response; }
}
