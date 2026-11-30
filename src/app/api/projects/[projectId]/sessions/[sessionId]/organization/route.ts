import { projectSessionAction, type ProjectSessionContext } from '@/shared/protocol/project-session-api.server';
export const PATCH=(request:Request,context:ProjectSessionContext)=>projectSessionAction(request,context,'organization');
