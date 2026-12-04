import { assertAdminActor, currentIdentity, withUserRequest } from '@/application/user-actor';
import { getGuestToolCatalog, getToolCatalog } from '@/bootstrap/tool-configuration.server';
import { DomainError, isDomainError } from '@/domain/errors';
import { dataResponse, errorResponse } from '@/shared/protocol/api';

export const runtime = 'nodejs';

export function GET(request: Request) {
  try {
    return withUserRequest(request, () => {
      const query = new URL(request.url).searchParams;
      const audience = query.getAll('audience');
      if (audience.length > 1 || audience.length === 1 && audience[0] !== 'guest') throw new DomainError('INVALID_INPUT', 'audience参数无效', 400, true);
      if (audience[0] === 'guest') { assertAdminActor(); return dataResponse(getGuestToolCatalog(), { headers: { 'cache-control': 'no-store' } }); }
      const identity = currentIdentity();
      if (identity && identity.user.name !== 'admin') throw new DomainError('FORBIDDEN', '访客不能读取工具配置目录', 403, false);
      return dataResponse(getToolCatalog(), { headers: { 'cache-control': 'no-store' } });
    });
  }
  catch (error) { return errorResponse(isDomainError(error) ? error : new DomainError('TOOL_CATALOG_UNAVAILABLE', '无法读取工具目录', 503, true)); }
}
