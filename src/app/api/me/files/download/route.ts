import { createUserFiles } from '@/application/user-files-service';
import { currentIdentity, withUserRequest } from '@/application/user-actor';
import { DomainError } from '@/domain/errors';
import { errorResponse } from '@/shared/protocol/api';
import { fileDownloadResponse } from '@/shared/protocol/file-download-response.server';

export const runtime = 'nodejs';
export function GET(request: Request) {
  try {
    return withUserRequest(request, () => {
      const identity = currentIdentity();
      if (!identity || identity.user.name === 'admin') throw new DomainError('FORBIDDEN', '仅访客可读取自己的文件', 403, false);
      const query = new URL(request.url).searchParams;
      if (query.getAll('path').length !== 1) throw new DomainError('INVALID_INPUT', '缺少文件路径', 400, true);
      return fileDownloadResponse(createUserFiles(identity.user.name).download(query.get('path') ?? ''));
    });
  } catch (error) { return errorResponse(error); }
}
