import { createUserFiles } from '@/application/user-files-service';
import { currentIdentity, withUserRequest } from '@/application/user-actor';
import { DomainError } from '@/domain/errors';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    assertUserApiOrigin(request);
    const body = await jsonBody(request, 65536);
    return withUserRequest(request, () => {
      const identity = currentIdentity();
      if (!identity || identity.user.name === 'admin') throw new DomainError('FORBIDDEN', '仅访客可定位自己的文件', 403, false);
      if (Object.keys(body).some(key => !['path', 'scope'].includes(key)) || typeof body.path !== 'string' || !body.path || Buffer.byteLength(body.path) > 4096 || body.path.includes('\0')) {
        throw new DomainError('INVALID_INPUT', '文件定位参数无效', 400, true);
      }
      return dataResponse(createUserFiles(identity.user.name).resolve(body.path), { headers: { 'cache-control': 'no-store' } });
    });
  } catch (error) { return errorResponse(error); }
}
