import type { ProjectSessionContext } from '@/shared/protocol/project-session-api.server';

async function handleAssistant(request: Request, context: ProjectSessionContext) {
  const { projectSessionAction } = await import('@/shared/protocol/project-session-api.server');
  return projectSessionAction(request, context, 'assistant');
}

export { handleAssistant as GET, handleAssistant as PUT };
