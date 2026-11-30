import { assertAdminActor, withUserRequest } from "@/application/user-actor";
import { getImageWorkbench } from "@/bootstrap/images.server";
import { createImageApi } from "@/shared/protocol/image-api.server";
import { errorResponse } from "@/shared/protocol/api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ segments?: string[] }> },
) {
  try {
    return await withUserRequest(request, async () => {
      assertAdminActor();
      return createImageApi(getImageWorkbench())(request, (await context.params).segments ?? []);
    });
  } catch (error) { return errorResponse(error); }
}
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
