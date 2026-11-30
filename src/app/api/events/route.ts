import { withUserRequest } from '@/application/user-actor';
import { resolveApplicationResource } from '@/bootstrap/application-events.server';
import { applicationEventResponse } from '@/shared/protocol/application-event-response.server';
import { errorResponse } from '@/shared/protocol/api';
import { getUserManagement } from '@/bootstrap/users.server';
import { readUserCookie } from '@/infrastructure/auth/user-credentials.server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(request: Request) {
  try {
    return withUserRequest(request, () => {
      return applicationEventResponse(request, resource => {
        if (resource === '/api/users') return {
          read: () => getUserManagement().list(readUserCookie(request.headers.get('cookie'))),
          matches: change => change.topic === 'users',
        };
        const subscription = resolveApplicationResource(resource);
        return {
          ...subscription,
          read: () => withUserRequest(request, subscription.read),
          matches: change => {
            try { return withUserRequest(request, () => subscription.matches(change)); }
            // A revoked identity must reach read() so the client receives the
            // authentication error, rather than silently retaining old data.
            catch { return true; }
          },
        };
      });
    });
  }
  catch (error) { return errorResponse(error); }
}
