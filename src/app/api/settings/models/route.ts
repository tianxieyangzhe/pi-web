import { assertAdminActor, withUserRequest } from '@/application/user-actor';
import { createModelSettingsService } from '@/application/model-settings-service';
import { DomainError } from '@/domain/errors';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
const settings = createModelSettingsService();
function assertNoQuery(request: Request) {
  if (new URL(request.url).search) throw new DomainError('INVALID_INPUT', '模型设置不接受查询参数', 400, true);
}
export async function GET(request: Request) {
  try {
    return await withUserRequest(request, async () => {
      assertAdminActor();
      assertNoQuery(request);
      const view = await settings.get();
      return dataResponse(view, { headers: { etag: view.revision } });
    });
  } catch (error) { return errorResponse(error); }
}
export async function PATCH(request: Request) {
  try {
    assertUserApiOrigin(request);
    return await withUserRequest(request, async () => {
      assertAdminActor();
      assertNoQuery(request);
      const view = await settings.update(request.headers.get('if-match'), await jsonBody(request));
      return dataResponse(view, { headers: { etag: view.revision } });
    });
  } catch (error) { return errorResponse(error); }
}
