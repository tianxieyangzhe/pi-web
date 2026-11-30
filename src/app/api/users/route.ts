import { getUserManagement } from '@/bootstrap/users.server';
import { userEtag } from '@/domain/user';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin, userApiCookie } from '@/shared/protocol/users-api.server';

export const runtime = 'nodejs';
export function GET(request: Request) {
  try { return dataResponse(getUserManagement().list(userApiCookie(request))); }
  catch (error) { return errorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const cookie = userApiCookie(request);
    assertUserApiOrigin(request);
    const user = await getUserManagement().create(cookie, await jsonBody(request));
    return dataResponse(user, { status: 201, headers: { etag: userEtag(user) } });
  } catch (error) { return errorResponse(error); }
}
