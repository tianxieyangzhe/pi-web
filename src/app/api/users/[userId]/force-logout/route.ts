import { getUserAuth } from '@/bootstrap/users.server';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin, userApiCookie } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
type Context = { params: Promise<{ userId: string }> };
export async function POST(request: Request, context: Context) {
  try {
    assertUserApiOrigin(request);
    await jsonBody(request, 65536, true);
    const result = await getUserAuth().forceLogout(userApiCookie(request), (await context.params).userId, request.headers.get('idempotency-key') ?? '');
    return dataResponse(result, { headers: { 'cache-control': 'no-store' } });
  } catch (error) { return errorResponse(error); }
}
