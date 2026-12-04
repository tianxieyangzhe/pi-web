import { useIdentity } from '../../auth/login-gate';
import { Button } from '../../components/button';
import { useState } from 'react';
import { ArrowRight, FolderKanban, Plus } from 'lucide-react';
import type { Project } from '../../domain/models';
import type { WorkspaceRecord } from '../../../src/domain/workspace';
import { AuxiliaryDialog } from '../auxiliary-dialog';

export function ProjectSessionCreateDialog({projects,workspaces,creatingProjectId,onClose,onSelectProject,onSelectWorkspace,onCreateProject}:{projects:Project[];workspaces:WorkspaceRecord[];creatingProjectId:string|null;onClose:()=>void;onSelectProject:(id:string,body?:Record<string,unknown>)=>void;onSelectWorkspace:(workspace:WorkspaceRecord)=>void;onCreateProject:()=>void}) {
  const [purpose,setPurpose]=useState('');
  const canCreateProject=useIdentity()?.user?.name==='admin';
  const creating=creatingProjectId!==null;
  return <AuxiliaryDialog centered title="新建项目/工作区会话" onClose={onClose}>
    <div className="space-y-5 p-5">
      <section aria-label="选择工作区" className="space-y-3">
        <h3 className="text-sm font-medium text-slate-700">工作区</h3>
        {workspaces.length?<div className="project-session-picker">{workspaces.map(workspace=><Button variant="ghost" size="row" className="project-session-picker__option" key={workspace.id} type="button" disabled={creating} onClick={()=>onSelectWorkspace(workspace)}>
          <FolderKanban size={16}/><span className="project-session-picker__name">{workspace.name}</span><span className="project-session-picker__action">选择工作目录<ArrowRight size={14}/></span>
        </Button>)}</div>:<p className="text-sm text-slate-500">暂无可用工作区。</p>}
      </section>
      <section aria-label="选择项目" className="space-y-3">
        <h3 className="text-sm font-medium text-slate-700">项目</h3>
        {projects.length?<>
          <label className="block text-sm">会话说明（可选）<input className="mt-2 block w-full rounded border border-slate-200 p-2" maxLength={500} value={purpose} onChange={event=>setPurpose(event.target.value)} placeholder="新会话" disabled={creating}/></label>
          <div className="project-session-picker">{projects.map(project=><Button variant="ghost" size="row" className="project-session-picker__option" key={project.id} type="button" disabled={creating} onClick={()=>onSelectProject(project.id,{purpose})}>
            <FolderKanban size={16}/><span className="project-session-picker__name">{project.name}</span><span className="project-session-picker__action">{creatingProjectId===project.id?'创建中…':'新建并进入'}<ArrowRight size={14}/></span>
          </Button>)}</div>
        </>:<div><p className="text-sm text-slate-500">暂无可用项目。</p>{canCreateProject?<Button variant="primary" className="mt-3" disabled={creating} onClick={onCreateProject}><Plus size={14}/>新建项目</Button>:<p className="mt-3 text-sm text-slate-500">请联系管理员分配可用项目。</p>}</div>}
      </section>
    </div>
  </AuxiliaryDialog>;
}
