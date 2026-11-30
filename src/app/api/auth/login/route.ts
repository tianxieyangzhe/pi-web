import { getUserAuth } from '@/bootstrap/users.server';
import { userCookie } from '@/infrastructure/auth/user-credentials.server';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin, userApiCookie } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  try {
    assertUserApiOrigin(request);
    const result = await getUserAuth().login(await jsonBody(request, 65536), userApiCookie(request), null);
    const secure = new URL(request.url).protocol === 'https:';
    return dataResponse(result.identity, { headers: { 'cache-control': 'no-store', 'set-cookie': userCookie(result.cookie, secure) } });
  } catch (error) { return errorResponse(error); }
}
