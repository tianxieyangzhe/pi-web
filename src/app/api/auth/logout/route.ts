import { isDomainError } from '@/domain/errors';
import { getUserAuth } from '@/bootstrap/users.server';
import { userCookie } from '@/infrastructure/auth/user-credentials.server';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin, userApiCookie } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    assertUserApiOrigin(request);
    await jsonBody(request, 65536, true);
    const result = await getUserAuth().logout(userApiCookie(request));
    const secure = new URL(request.url).protocol === 'https:';
    return dataResponse(result, { headers: { 'cache-control': 'no-store', 'set-cookie': userCookie(null, secure) } });
  } catch (error) {
    const response = errorResponse(error);
    if (isDomainError(error) && (error.code === 'USER_LOGOUT_PENDING' || error.code === 'USER_LOGOUT_FAILED')) {
      response.headers.set('set-cookie', userCookie(null, new URL(request.url).protocol === 'https:'));
    }
    return response;
  }
}
