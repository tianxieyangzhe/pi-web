import { getUserAuth } from '@/bootstrap/users.server';
import { userApiCookie } from '@/shared/protocol/users-api.server';
import { dataResponse, errorResponse } from '@/shared/protocol/api';

export const runtime = 'nodejs';
export function GET(request: Request) {
  try { return dataResponse(getUserAuth().session(userApiCookie(request))); }
  catch (error) { return errorResponse(error); }
}
