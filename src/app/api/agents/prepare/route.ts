import { assertAdminActor, withUserRequest } from '@/application/user-actor';
import { services } from '@/bootstrap/composition-root.server';
import { createAgentPreparationApi } from '@/shared/protocol/agent-preparation-api.server';
import { errorResponse } from '@/shared/protocol/api';
export const runtime='nodejs';
const prepare = createAgentPreparationApi(services.agentPreparation);
export function POST(request: Request) {
  try { return withUserRequest(request, () => { assertAdminActor(); return prepare(request); }); }
  catch (error) { return errorResponse(error); }
}
