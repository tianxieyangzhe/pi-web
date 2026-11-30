import { createUserFiles } from '@/application/user-files-service';
import { currentIdentity, withUserRequest } from '@/application/user-actor';
import { DomainError } from '@/domain/errors';
import { dataResponse, errorResponse } from '@/shared/protocol/api';

export const runtime = 'nodejs';
export function GET(request: Request) {
  try {
    return withUserRequest(request, () => {
      const identity = currentIdentity();
      if (!identity || identity.user.name === 'admin') throw new DomainError('FORBIDDEN', '仅访客可读取自己的文件', 403, false);
      const query = new URL(request.url).searchParams;
      if (query.getAll('path').length !== 1) throw new DomainError('INVALID_INPUT', '缺少文件路径', 400, true);
      return dataResponse(createUserFiles(identity.user.name).content(query.get('path') ?? ''), { headers: { 'cache-control': 'no-store' } });
    });
  } catch (error) { return errorResponse(error); }
}
