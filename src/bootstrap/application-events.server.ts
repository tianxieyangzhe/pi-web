import {promptSettings} from './prompt-settings.server';
import 'server-only';
import { grantedIds } from '@/application/user-actor';
import { services } from './composition-root.server';
import { workspaceServices } from './workspace.server';
import { database } from '@/infrastructure/database/database.server';
import { createApplicationEventQueries } from '@/infrastructure/database/application-event-queries';
import { DomainError } from '@/domain/errors';
import type { ResourceSubscription } from '@/shared/protocol/application-event-response.server';

const queries = createApplicationEventQueries(database);

/** Reads only existing API projections; navigation never parses a Pi transcript. */
export function resolveApplicationResource(resource: string): ResourceSubscription {
  if (resource === 'catalog') return {
    read: () => ({ projects: services.catalog.listProjects(), agents: services.catalog.listAgents(), mcps: services.catalog.listMcps(), workspaces: workspaceServices.list() }),
    matches: change => change.topic === 'catalog',
  };
  if (resource === 'navigation') return {
    read: () => queries.navigation(id => services.execution.events.activitySnapshot(id)?.running === true, id => workspaceServices.events.activitySnapshot(id)?.running === true, { projectIds: grantedIds('project'), workspaceIds: grantedIds('workspace') }),
    matches: change => change.topic === 'catalog' || change.topic === 'sessions' || change.topic === 'session',
  };
  const prompt=/^\/api\/(projects|workspaces)\/([^/]+)\/prompt-settings(\/generations)?$/.exec(resource);
  if(prompt){const scope={kind:prompt[1]==='projects'?'project' as const:'workspace' as const,id:prompt[2]};return {read:()=>prompt[3]?promptSettings.list(scope):promptSettings.get(scope),matches:change=>change.topic==='catalog'||change.key===`${scope.kind}:${scope.id}`&&change.topic===(prompt[3]?'prompt-generations':'prompt-settings')};}
  const sessions = /^\/api\/(projects|workspaces)\/([^/]+)\/sessions$/.exec(resource);
  if (sessions) {
    const [,kind,id] = sessions;
    return {
      read: () => kind === 'projects' ? services.projectSessions.list(id) : workspaceServices.sessions(id),
      matches: change => change.topic === 'sessions' || change.topic === 'catalog' || change.topic === 'session' && queries.ownsSession(kind as 'projects'|'workspaces',id,change.key ?? ''),
    };
  }
  const sessionResource = /^\/api\/(projects|workspaces)\/([^/]+)\/sessions\/([^/]+)\/(messages|context-files)$/.exec(resource);
  if(sessionResource){
    const [,kind,ownerId,sessionId,part]=sessionResource;
    return {
      read:()=>{
        if(!queries.ownsSession(kind as 'projects'|'workspaces',ownerId,sessionId))throw new DomainError('NOT_FOUND','会话不存在',404,true);
        if(kind==='projects'){
          services.projectSessions.get(ownerId,sessionId);
          return part==='messages'?services.execution.messages(sessionId):services.execution.contextFiles(sessionId);
        }
        return part==='messages'?workspaceServices.messages(ownerId,sessionId):workspaceServices.contextFiles(ownerId,sessionId);
      },
      matches:change=>change.key===sessionId&&(part==='messages'?change.topic==='session':change.topic==='context-files')||change.topic==='sessions'&&(part==='messages'||!queries.ownsSession(kind as 'projects'|'workspaces',ownerId,sessionId)),
    };
  }
  throw new DomainError('INVALID_INPUT','不支持的订阅资源',400,true);
}
