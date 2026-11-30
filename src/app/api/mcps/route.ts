import { withUserRequest } from "@/application/user-actor";
import { services } from "@/bootstrap/composition-root.server";
import { dataResponse, errorResponse, jsonBody } from "@/shared/protocol/api";
import { idempotentMutation } from "@/shared/protocol/idempotency.server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try { return withUserRequest(request, () => dataResponse(services.catalog.listMcps())); } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  return withUserRequest(request, () => idempotentMutation(request, "mcps:create", async () => {
    try { return dataResponse(services.catalog.createMcp(await jsonBody(request)), { status: 201 }); }
    catch (error) { return errorResponse(error); }
  }));
}
