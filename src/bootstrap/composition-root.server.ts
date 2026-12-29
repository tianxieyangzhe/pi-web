import {createSessionAssistantStore} from "@/infrastructure/database/session-assistant-repository";
import {database} from "@/infrastructure/database/database.server";
import { sessionArchiveStore } from '@/infrastructure/sessions/session-archive.server';
import { createSessionAssistantAccess } from "@/application/session-assistant-service";
import { guardUserService, userAuthorizationVersion } from '@/application/user-actor';
import {sessionLocks} from '@/application/session-lock';
import {DomainError} from '@/domain/errors';
import "server-only";
import { createCatalogService } from "@/application/catalog-service";
import { createSessionExecutionService } from "@/application/session-execution-service";
import {sessionOpenHistory} from "@/infrastructure/sessions/session-open-history.server";
import { createProjectSessionService } from "@/application/project-session-service";
import { createSessionToolsService } from "@/application/session-tools-service";
import { prepareToolRun } from './tool-configuration.server';
import { createNativeContextService } from "@/application/native-context-service";
import { agentRepository } from "@/infrastructure/database/agent-repository.server";
import { mcpRepository } from "@/infrastructure/database/mcp-repository.server";
import { projectRepository } from "@/infrastructure/database/project-repository.server";
import { sessionRepository } from "@/infrastructure/database/session-repository.server";
import { schemaCompatible, assertSchemaCompatible } from "@/infrastructure/database/database.server";
import { piSessionRuntime } from "@/infrastructure/pi/pi-session-runtime.server";
import { normalizeProjectRoot } from "@/infrastructure/projects/project-path.server";
import { resolveProjectReference, readProjectBytes } from "@/infrastructure/projects/project-files.server";
import { sessionContextFiles } from "@/infrastructure/references/session-context-files.server";
function createServices() {
  const assistants=createSessionAssistantAccess(createSessionAssistantStore(database,assertSchemaCompatible),id=>agentRepository.get(id));
  const catalog = createCatalogService({
    projects: projectRepository,
    mcps: mcpRepository,
    agents: agentRepository,
    normalizeProjectRoot,
    deletion:{assertIdle(id){execution.deletion.assertIdle(id);},forgetDeleted(id){execution.deletion.forgetDeleted(id);}},
    assertProjectMutable(id){for(const session of sessionRepository.listForProject(id)){if(execution.hasLease(session.id)||sessionLocks.has(session.id)||['starting','running','interrupting'].includes(session.state))throw new DomainError('SESSION_BUSY','项目仍有打开或活动操作',409,true);}}
  });
  const execution = createSessionExecutionService({assistants,openHistory:sessionOpenHistory,
    contextFiles:sessionContextFiles,
    assertContextWritable:(projectId,id)=>{assertSchemaCompatible();},
    readContextFile:reference=>{
      const project=projectRepository.get(reference.projectId);
      if(!project||project.status!=='active')throw new DomainError('REFERENCE_OUTSIDE_SCOPE','参考项目不可用',403,true);
      return {name:reference.path.split('/').at(-1)!,bytes:readProjectBytes(project.rootPath,reference.path,50_000_000)};
    },
    sessions: sessionRepository,
    catalog,
    projects: projectRepository,
    runtime: piSessionRuntime,
    resolveProjectReference,
  });
  let sessionTools: ReturnType<typeof createSessionToolsService>;
  const nativeContext = createNativeContextService({changed:id=>execution.events.agent(id,{type:"context_changed"}),sessions:sessionRepository,projects:projectRepository,runtime:piSessionRuntime,assertWritable:assertSchemaCompatible,assertLease:execution.assertLease});
  const projectSessions = createProjectSessionService({archives:sessionArchiveStore,openHistory:sessionOpenHistory,imageLocked:id=>{const handle=piSessionRuntime.getHandle(id);return !!(handle&&piSessionRuntime.imageActivity(handle));},preview:value=>piSessionRuntime.preview(value),projects:projectRepository,sessions:sessionRepository,hasLease:execution.hasLease,operationRunning:id=>(sessionTools?.running(id)??false)||nativeContext.running(id),writable:()=>schemaCompatible,releaseHandle:id=>execution.close(id)});
  sessionTools = createSessionToolsService({prepareTools:prepareToolRun,sessions:sessionRepository,projects:projectRepository,runtime:piSessionRuntime,execution,assertWritable:assertSchemaCompatible,present:projectSessions.present,catalog,externalRunning:nativeContext.running});
  return {
    userAuthorizationVersion,
    catalog,
    sessionTools,
    execution,
    projectSessions,
    nativeContext
  };
}
const state = globalThis as typeof globalThis & {
  __sessionServicesWithoutProjectRulesV2?: ReturnType<typeof createServices>;
};
const currentServices = state.__sessionServicesWithoutProjectRulesV2 ??= createServices();
// Keep active execution/lease state across HMR, but refresh stateless catalog rules.
Object.assign(currentServices.catalog, createCatalogService({
  projects: projectRepository,
  mcps: mcpRepository,
  agents: agentRepository,
  normalizeProjectRoot,
  deletion:currentServices.execution.deletion,
  assertProjectMutable(id){for(const session of sessionRepository.listForProject(id)){if(currentServices.execution.hasLease(session.id)||sessionLocks.has(session.id)||['starting','running','interrupting'].includes(session.state))throw new DomainError('SESSION_BUSY','项目仍有打开或活动操作',409,true);}}
}));
export const services = guardUserService(currentServices);
