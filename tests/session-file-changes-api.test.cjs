require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {fixture}=require('./workspace-fixture.cjs');
const {createSessionExecutionService}=require('../src/application/session-execution-service.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createWorkspaceService}=require('../src/application/workspace-service.ts');
const {workspaceDirectories}=require('../src/infrastructure/workspaces/directories.server.ts');
const tick=()=>new Promise(setImmediate);
const node=(id,parentId,message)=>({entry:{id,parentId,type:'message',message},label:null,labelTimestamp:null});
for(const mode of ['project','workspace'])test(`${mode} changes API uses live native edit boundaries and forgets them on reconstruction`,{timeout:5000},async()=>{
 const f=fixture();let service,owner,id,release,entries=[node('old',null,{role:'user',content:'earlier'})];
 const projects=createProjectRepository(f.db),sessions=createSessionRepository(f.db);
 const build=()=>mode==='project'?createSessionExecutionService({projects,sessions,runtime:f.runtime,catalog:{}}):createWorkspaceService({repository:f.repository,directories:workspaceDirectories,runtime:f.runtime});
 const read=selection=>mode==='project'?service.changes(id,selection):service.changes(owner,id,selection);
 f.runtime.readTree=async()=>({entries,activeLeafId:entries.at(-1)?.entry.id??null});
 try{
  if(mode==='project'){owner=projects.create({name:'P',kind:'code',description:null,rootPath:f.a,status:'active'}).id;id=sessions.create({projectId:owner,purpose:'',agentId:null,agentSnapshot:null,mcpIds:[],mcpSnapshots:[]}).id;}
  else{owner=(await f.service.save(null,{name:'W',projects:[{rootPath:f.a}],defaultProjectIndex:0},'w')).id;id=f.service.createSession(owner,{},'s').id;}
  service=build();const lease=mode==='project'?await service.open(id,'open'):await service.open(owner,id);
  assert.equal((await read()).status,'boundary_unavailable');
  let entered;const started=new Promise(resolve=>{entered=resolve;});
  f.runtime.send=async()=>{entered();await new Promise(resolve=>{release=resolve;});};
  if(mode==='project')service.accept(id,'edit');else await service.accept(owner,id,{content:'edit'},'root',lease.leaseId);
  await started;
  const patch='-old\n+new';entries.push(node('call','old',{role:'assistant',content:[{type:'toolCall',id:'edit',name:'edit',arguments:{path:path.join(f.inputs.at(-1).workingDirectory,'src/file.ts')}}]}),node('result','call',{role:'toolResult',toolCallId:'edit',toolName:'edit',details:{diff:patch,firstChangedLine:1}}));
  const live=await read();assert.equal(live.status,'running');assert.equal(live.files.length,1);assert.equal(live.files[0].path,'src/file.ts');
  release();await tick();await tick();
  const complete=await read();assert.equal(complete.status,'recorded');
  const content=await read({runId:complete.runId,fileId:'result'});assert.deepEqual(content.edits,[{entryId:'result',patch,firstChangedLine:1}]);
  entries.push(node('later-call','result',{role:'assistant',content:[{type:'toolCall',id:'later',name:'edit',arguments:{path:'later.ts'}}]}),node('later-result','later-call',{role:'toolResult',toolCallId:'later',toolName:'edit',details:{diff:'+later'}}));
  assert.deepEqual(await read(),complete,'completed range excludes later native entries');
  await assert.rejects(()=>read({runId:'foreign',fileId:'result'}),e=>e.code==='CHANGE_RUN_REPLACED');
  await assert.rejects(()=>read({runId:complete.runId,fileId:'missing'}),e=>e.code==='NOT_FOUND');
  service=build();assert.equal((await read()).status,'boundary_unavailable');
  assert(!require('node:fs').existsSync(path.join(f.root,'session-file-changes')));
 }finally{release?.();if(service&&id)await service.deleteSession(owner,id);f.close();}
});
