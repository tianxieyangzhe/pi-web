import { createUserFiles } from '@/application/user-files-service';
import { currentIdentity, withUserRequest } from '@/application/user-actor';
import { DomainError } from '@/domain/errors';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
function caller() {
  const identity = currentIdentity();
  if (!identity || identity.user.name === 'admin') throw new DomainError('FORBIDDEN', '仅访客可读取自己的文件', 403, false);
  return identity.user.name;
}
export async function DELETE(request: Request) {
  try {
    assertUserApiOrigin(request);
    if (new URL(request.url).search) throw new DomainError('INVALID_INPUT', '删除文件不接受查询参数', 400, true);
    const body = await jsonBody(request, 32 * 1024);
    return withUserRequest(request, () => {
      const name = caller();
      const { path, type } = body;
      if (Object.keys(body).some(key => key !== 'path' && key !== 'type') || typeof path !== 'string' || (type !== 'file' && type !== 'directory')) {
        throw new DomainError('INVALID_INPUT', '删除请求需要文件路径和类型', 400, true);
      }
      return dataResponse(createUserFiles(name).remove(path, type), { headers: { 'cache-control': 'no-store' } });
    });
  } catch (error) { return errorResponse(error); }
}
export function GET(request: Request) {
  try {
    return withUserRequest(request, () => {
      const query = new URL(request.url).searchParams;
      if ([...query.keys()].some(key => key !== 'path') || query.getAll('path').length > 1) throw new DomainError('INVALID_INPUT', '只接受唯一path参数', 400, true);
      return dataResponse(createUserFiles(caller()).list(query.get('path') ?? ''), { headers: { 'cache-control': 'no-store' } });
    });
  } catch (error) { return errorResponse(error); }
}
