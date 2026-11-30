import { DomainError } from '@/domain/errors';
import { readUserCookie } from '@/infrastructure/auth/user-credentials.server';
import { assertSameOrigin } from '@/infrastructure/auth/request-origin.server';

export function userApiCookie(request: Request) {
  if (new URL(request.url).search) throw new DomainError('INVALID_INPUT', '此接口不接受查询参数', 400, true);
  return readUserCookie(request.headers.get('cookie'));
}
export function assertUserApiOrigin(request: Request) {
  assertSameOrigin(request);
}
