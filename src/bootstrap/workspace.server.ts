import { sessionArchiveStore } from '@/infrastructure/sessions/session-archive.server';
import { guardUserService, userAuthorizationVersion } from '@/application/user-actor';
import {projectRepository} from '@/infrastructure/database/project-repository.server';
import { createSessionAssistantAccess } from "@/application/session-assistant-service";
import {createSessionAssistantStore} from "@/infrastructure/database/session-assistant-repository";
import { agentRepository } from "@/infrastructure/database/agent-repository.server";
import "server-only";
import { createSessionFileService } from "@/application/session-file-service";
import { readSessionFile, openSessionFile } from "@/infrastructure/references/session-file-reader.server";
import { resolveProjectReferenceAt, readProjectBytes } from '@/infrastructure/projects/project-files.server';
import { sessionContextFiles } from '@/infrastructure/references/session-context-files.server';
import { listWorkspaceProjectFiles, readWorkspaceProjectChanges } from '@/infrastructure/workspaces/project-files.server';
import path from 'node:path';
import { database, assertSchemaCompatible } from '@/infrastructure/database/database.server';
import { createWorkspaceRepository } from '@/infrastructure/database/workspace-repository';
import { workspaceDirectories } from '@/infrastructure/workspaces/directories.server';
import { piSessionRuntime } from '@/infrastructure/pi/pi-session-runtime.server';
import {sessionOpenHistory} from '@/infrastructure/sessions/session-open-history.server';
import { createWorkspaceService } from '@/application/workspace-service';
import { prepareToolRun } from './tool-configuration.server';
import { readWorkspaceFile, downloadWorkspaceFile, openWorkspaceFile } from '@/infrastructure/workspaces/file-preview.server';
import { DomainError } from '@/domain/errors';
function create() {
  const repository=createWorkspaceRepository(database);
  const service = createWorkspaceService({archives:sessionArchiveStore,prepareTools:prepareToolRun,findProject:id=>projectRepository.get(id),assistants:createSessionAssistantAccess(createSessionAssistantStore(database,assertSchemaCompatible),id=>agentRepository.get(id)),contextFiles:sessionContextFiles,assertWritable:assertSchemaCompatible,
    readContextFile:(workspaceId,reference)=>{
      const project=repository.get(workspaceId)?.projects.find(item=>item.id===reference.projectId);
      if(!project)throw new DomainError('REFERENCE_OUTSIDE_SCOPE','参考项目不属于当前工作区',403,true);
      return {name:reference.path.split('/').at(-1)!,bytes:readProjectBytes(project.rootPath,reference.path,50_000_000)};
    },sessionFiles:createSessionFileService((id,sid)=>repository.session(id,sid),readSessionFile,openSessionFile),openHistory:sessionOpenHistory,preview:value=>piSessionRuntime.preview(value),repository,directories:workspaceDirectories,runtime:piSessionRuntime,openFile:(workspaceId,projectId,relative)=>openWorkspaceFile(repository.get(workspaceId)!.projects,projectId,relative),downloadFile:(workspaceId,projectId,relative)=>downloadWorkspaceFile(repository.get(workspaceId)!.projects,projectId,relative),readFile:(workspaceId,projectId,relative,link)=>readWorkspaceFile(repository.get(workspaceId)!.projects,projectId,relative,link),listFiles:async(workspaceId,projectId,relative)=>{
    return listWorkspaceProjectFiles(repository.get(workspaceId)!.projects,projectId,relative);
  },projectChanges:(workspaceId,projectId)=>readWorkspaceProjectChanges(repository.get(workspaceId)!.projects,projectId),resolveReference:(workspaceId,reference)=>{
    const project=repository.get(workspaceId)?.projects.find(item=>item.id===reference.projectId);
    if(!project||path.isAbsolute(reference.path))throw new DomainError('PATH_OUTSIDE_WORKSPACE','参考文件不属于工作区',403,true);
    return resolveProjectReferenceAt(project.rootPath,reference.path);
  }});
  return Object.assign(service, { userAuthorizationVersion });
}
const globalState=globalThis as typeof globalThis & {__workspaceServicesWithoutProjectRulesV2?:ReturnType<typeof create>};
export const workspaceServices=guardUserService(globalState.__workspaceServicesWithoutProjectRulesV2??=create());
