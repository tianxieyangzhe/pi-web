require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),fs=require('node:fs'),path=require('node:path');
let temporaryRoot,services;
const actor={user:{id:'admin',name:'admin'}};
async function setup(mode){
  const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai'),load=Module._load;
  Module._load=function(name,...args){
    if(name==='@earendil-works/pi-coding-agent')return pi;
    if(name==='@earendil-works/pi-ai')return ai;
    if(name==='@/bootstrap/users.server')return {getUserAuth:()=>({authenticate:()=>actor})};
    if(name==='@/infrastructure/auth/user-settings.server')return {getUserSettings:()=>({guestMode:true})};
    if(name==='@/infrastructure/application-config-root')return {get applicationConfigRoot(){return temporaryRoot;}};
    if(name==='@/bootstrap/composition-root.server')return {get services(){return services;}};
    return load.call(this,name,...args);
  };
  let f,runtime,handle;
  try{
    f=require('./workspace-fixture.cjs').fixture();temporaryRoot=f.root;
    const {PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts');
    const {initializeSession}=require('./support/initialize-pi-session.ts');
    const credentials={async read(){},async list(){return [];},async modify(){},async delete(){}};
    const models=await pi.ModelRuntime.create({credentials,modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
    models.registerProvider('fixture',{baseUrl:'http://localhost',apiKey:'fake',api:'openai-completions',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}]});
    runtime=new PiSessionRuntime(async()=>({runtime:models,model:models.getModel('fixture','fixture')}));
    const projects=require('../src/infrastructure/database/project-repository.ts').createProjectRepository(f.db);
    const sessions=require('../src/infrastructure/database/session-repository.ts').createSessionRepository(f.db);
    const p=projects.create({name:'P',rootPath:fs.realpathSync(f.a),kind:'code',status:'active',description:null});
    const w=f.repository.save(null,{name:'W',projects:[{rootPath:fs.realpathSync(f.a)}],defaultProjectIndex:0},'w');
    let s=mode==='project'?sessions.create({projectId:p.id,purpose:'keep purpose',agentId:null,agentSnapshot:null,mcpIds:[],mcpSnapshots:[]}):f.repository.createSession(w.id,undefined,'keep purpose','s');
    const manager=initializeSession(s.id,fs.realpathSync(f.a),path.join(f.root,'native'));
    manager.appendModelChange('fixture','fixture');manager.appendMessage({role:'user',content:'old context',timestamp:Date.now()});
    const ref={kind:'pi',sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),cwd:fs.realpathSync(f.a)};
    if(mode==='project')s=sessions.setNativeRefIfAbsent(s.id,ref);else {f.repository.bindNative(w.id,s.id,ref);s=f.repository.session(w.id,s.id);}
    const input={session:{...s,projectId:p.id,state:'idle',nativeRef:ref,agentSnapshot:null},workingDirectory:ref.cwd,projectSession:mode==='project',...(mode==='workspace'?{workspace:{id:w.id}}:{})};
    handle=await runtime.restore(input);
    let changes=0,lease='lease';
    const operations=require('../src/infrastructure/projects/operation-journal.server.ts').createProjectOperationStore(f.root);
    const assertKnown=(owner,id)=>{if(operations.list(owner,id).some(r=>!['completed','failed','acknowledged'].includes(r.phase)))throw new (require('../src/domain/errors.ts').DomainError)('REQUEST_UNKNOWN','pending',409,true);};
    const nativeContext=require('../src/application/native-context-service.ts').createNativeContextService({sessions,projects,runtime,operations,assertWritable:()=>{},assertKnown,changed:()=>changes++,assertLease:(_id,value)=>{if(value!==lease)throw new (require('../src/domain/errors.ts').DomainError)('RUNTIME_NOT_OPEN','bad lease',409,true);}});
    services={nativeContext,projectSessions:{get:(owner,id)=>{const value=sessions.get(id);if(!value||value.projectId!==owner)throw new (require('../src/domain/errors.ts').DomainError)('NOT_FOUND','missing',404,true);return value;}}};
    const service=require('../src/application/workspace-service.ts').createWorkspaceService({repository:f.repository,directories:require('../src/infrastructure/workspaces/directories.server.ts').workspaceDirectories,runtime});
    let route;
    if(mode==='project')route=require('../src/shared/protocol/project-session-api.server.ts').projectSessionAction;
    else{const opened=await service.open(w.id,s.id);lease=opened.leaseId;handle=runtime.getHandle(s.id);route=require('../src/shared/protocol/workspace-api.server.ts').createWorkspaceApi(service);}
    const owner=mode==='project'?p.id:w.id;
    async function call({key='clear-1',body={},token=lease,targetOwner=owner,origin='http://localhost'}={}){
      const request=new Request('http://localhost/api/clear',{method:'POST',headers:{origin,'content-type':'application/json','idempotency-key':key,'x-session-lease-id':token},body:JSON.stringify(body)});
      const response=mode==='project'?await route(request,{params:Promise.resolve({projectId:targetOwner,sessionId:s.id})},'context/clear'):await route(request,[targetOwner,'sessions',s.id,'context/clear']);
      return {status:response.status,...await response.json()};
    }
    return {...f,pi,runtime,handle,s,ref,call,input,operations,service,owner,lease,sessions,projects,changes:()=>changes,async cleanup(){if(mode==='workspace')service.close(s.id,lease);await runtime.close(handle);f.close();}};
  }catch(error){if(handle)await runtime.close(handle);f?.close();throw error;}
  finally{Module._load=load;}
}
for(const mode of ['project','workspace'])test(`${mode} context clear HTTP API preserves native tree and identity, rejects invalid requests, and never replays a completed key`,{timeout:5000},async()=>{
  const f=await setup(mode);
  try{
    const snapshot=()=>fs.readFileSync(f.ref.sessionFile,'utf8'),original=snapshot(),oldEntries=f.handle.manager.getEntries(),oldLeaf=f.handle.manager.getLeafId();
    const beforeModel=f.handle.session.model.id;
    for(const [options,status] of [[{body:{force:true}},400],[{key:''},400],[{token:'expired'},409],[{targetOwner:'outside'},404],[{origin:'http://other-host'},403]])assert.equal((await f.call(options)).status,status);
    assert.equal(snapshot(),original);
    assert.equal((await f.runtime.inspect(f.input)).canCompact,false);
    const result=await f.call();assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.data.inspection.canClear,false);
    assert.equal(f.handle.manager.buildSessionContext().messages.length,0);
    assert.deepEqual(f.handle.manager.getEntries().slice(0,oldEntries.length),oldEntries);
    assert.equal(f.handle.manager.getEntries().find(e=>e.customType==='context_cleared').data.previousLeafId,oldLeaf);
    assert.equal(f.handle.manager.getSessionFile(),f.ref.sessionFile);assert.equal(f.handle.manager.getSessionId(),f.ref.sessionId);
    assert.equal(f.handle.session.model.id,beforeModel);
    const reopened=f.pi.SessionManager.open(f.ref.sessionFile);assert.equal(reopened.buildSessionContext().messages.length,0);assert.deepEqual(reopened.getEntries(),f.handle.manager.getEntries());
    const after=snapshot();assert.equal((await f.call()).status,200);assert.equal(snapshot(),after);
    f.handle.manager.appendMessage({role:'user',content:'new context',timestamp:Date.now()});f.handle.session.refreshContext();
    assert.equal((await f.call()).status,200);assert.equal(f.handle.manager.buildSessionContext().messages.at(-1).content,'new context');
    assert.equal((await f.call({key:'clear-2'})).status,200);assert.equal(f.handle.manager.buildSessionContext().messages.length,0);
    const empty=snapshot();assert.equal((await f.call({key:'clear-empty'})).status,409);assert.equal(snapshot(),empty);
    if(mode==='project'){assert(f.changes()>0);assert.deepEqual(f.sessions.get(f.s.id).nativeRef,f.ref);}
    else assert.deepEqual(f.repository.session(f.owner,f.s.id).nativeRef,f.ref);
  }finally{await f.cleanup();}
});
for(const mode of ['project','workspace'])test(`${mode} context clear API serializes concurrent writes and preserves unknown results without retry`,{timeout:5000},async()=>{
  const f=await setup(mode);
  try{
    let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});
    f.runtime.clearContext=async()=>{enter();await wait;throw Error('controlled persistence failure');};
    const pending=f.call();await entered;
    const conflict=await f.call({key:'concurrent'});assert.equal(conflict.status,409);assert.equal(conflict.error.code,'SESSION_BUSY');
    release();const failed=await pending;assert.equal(failed.status,409);assert.equal(failed.error.code,'REQUEST_UNKNOWN');
    const after=fs.readFileSync(f.ref.sessionFile,'utf8');
    assert.equal((await f.call()).error.code,'REQUEST_UNKNOWN');assert.equal((await f.call({key:'new-key'})).error.code,'REQUEST_UNKNOWN');
    assert.equal(fs.readFileSync(f.ref.sessionFile,'utf8'),after);
  }finally{await f.cleanup();}
});
