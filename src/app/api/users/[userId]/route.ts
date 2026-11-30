import { getUserManagement } from '@/bootstrap/users.server';
import { DomainError } from '@/domain/errors';
import { userEtag } from '@/domain/user';
import { dataResponse, errorResponse, jsonBody } from '@/shared/protocol/api';
import { assertUserApiOrigin, userApiCookie } from '@/shared/protocol/users-api.server';

type Context = { params: Promise<{ userId: string }> };
export async function DELETE(request: Request, context: Context) {
  try {
    assertUserApiOrigin(request);
    if (new URL(request.url).search) throw new DomainError('INVALID_INPUT', '删除访客不接受查询参数', 400, true);
    // No request-provided names, paths, ownership or cleanup options.
    if (request.body) {
      const reader = request.body.getReader();
      try {
        while (true) { const chunk = await reader.read(); if (chunk.done) break; if (chunk.value.length) { await reader.cancel(); throw new DomainError('INVALID_INPUT', '删除访客不接受正文', 400, true); } }
      } finally { reader.releaseLock(); }
    }
    return dataResponse(await getUserManagement().remove(userApiCookie(request), (await context.params).userId, request.headers.get('if-match')));
  } catch (error) { return errorResponse(error); }
}
export const runtime = 'nodejs';
export async function GET(request: Request, context: Context) {
  try {
    const user = getUserManagement().get(userApiCookie(request), (await context.params).userId);
    return dataResponse(user, { headers: { etag: userEtag(user) } });
  } catch (error) { return errorResponse(error); }
}
export async function PUT(request: Request, context: Context) {
  try {
    const cookie = userApiCookie(request);
    assertUserApiOrigin(request);
    const user = await getUserManagement().update(cookie, (await context.params).userId,
      request.headers.get('if-match'), await jsonBody(request));
    return dataResponse(user, { headers: { etag: userEtag(user) } });
  } catch (error) { return errorResponse(error); }
}
