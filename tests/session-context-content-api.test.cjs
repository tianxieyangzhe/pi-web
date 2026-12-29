require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module'),fs=require('node:fs'),path=require('node:path');
let temporaryRoot,services;
let identity={user:{id:'admin',name:'admin'}};
async function setup(mode){
 const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai'),original=Module._load;
 Module._load=function(name,...args){
  if(name==='@earendil-works/pi-coding-agent')return pi;
  if(name==='@earendil-works/pi-ai')return ai;
  if(name==='@/bootstrap/users.server')return {getUserAuth:()=>({authenticate:()=>identity})};
  if(name==='@/infrastructure/auth/user-settings.server')return {getUserSettings:()=>({guestMode:true})};
  if(name==='@/infrastructure/application-config-root')return {get applicationConfigRoot(){return temporaryRoot;}};
  if(name==='@/bootstrap/composition-root.server')return {get services(){return services;}};
  return original.call(this,name,...args);
 };
 let f,runtime,handle;
 try{
  f=require('./workspace-fixture.cjs').fixture();temporaryRoot=f.root;
  const {PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts');
  const credentials={async read(){},async list(){return [];},async modify(){},async delete(){}};
  const models=await pi.ModelRuntime.create({credentials,modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
  models.registerProvider('fixture',{baseUrl:'http://localhost',apiKey:'fake',api:'openai-completions',models:[{id:'fixture',name:'fixture',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}]});
  runtime=new PiSessionRuntime(async()=>({runtime:models,model:models.getModel('fixture','fixture')}));
  const projects=require('../src/infrastructure/database/project-repository.ts').createProjectRepository(f.db);
  const sessions=require('../src/infrastructure/database/session-repository.ts').createSessionRepository(f.db);
  const p=projects.create({name:'P',rootPath:fs.realpathSync(f.a),kind:'code',status:'active',description:null});
  const w=f.repository.save(null,{name:'W',projects:[{rootPath:fs.realpathSync(f.a)}]},'w');
  let s=mode==='project'?sessions.create({projectId:p.id,purpose:'context',agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]}):f.repository.createSession(w.id,undefined,'context','s');
  const manager=require('./support/initialize-pi-session.ts').initializeSession(s.id,fs.realpathSync(f.a),path.join(f.root,'native'));
  manager.appendModelChange('fixture','fixture');
  manager.appendMessage({role:'user',content:'old message',timestamp:Date.now()});
  const ref={kind:'pi',sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),cwd:fs.realpathSync(f.a)};
  if(mode==='project')s=sessions.setNativeRefIfAbsent(s.id,ref);else{f.repository.bindNative(w.id,s.id,ref);s=f.repository.session(w.id,s.id);}
  const input={session:{...s,projectId:p.id,state:'idle',nativeRef:ref,assistantConfiguration:null},workingDirectory:ref.cwd,projectSession:mode==='project'};
  const nativeContext=require('../src/application/native-context-service.ts').createNativeContextService({sessions,projects,runtime,assertWritable(){throw Error('read must not request write access');}});
  const projectSessions=require('../src/application/project-session-service.ts').createProjectSessionService({sessions,projects});
  services={nativeContext,projectSessions};
  const agents=require('../src/infrastructure/database/agent-repository.ts').createAgentRepository(f.db);
  const store=require('../src/infrastructure/database/session-assistant-repository.ts').createSessionAssistantStore(f.db);
  const assistants=require('../src/application/session-assistant-service.ts').createSessionAssistantAccess(store,id=>agents.get(id));
  const service=require('../src/application/workspace-service.ts').createWorkspaceService({assistants,repository:f.repository,directories:require('../src/infrastructure/workspaces/directories.server.ts').workspaceDirectories,runtime});
  const route=mode==='project'?require('../src/app/api/projects/[projectId]/sessions/[sessionId]/context/content/route.ts').GET:require('../src/shared/protocol/workspace-api.server.ts').createWorkspaceApi(service);
  const owner=mode==='project'?p.id:w.id;
  async function call(targetOwner=owner,targetSession=s.id){
   const request=new Request('http://localhost/api/context/content');
   const response=mode==='project'?await route(request,{params:Promise.resolve({projectId:targetOwner,sessionId:targetSession})}):await route(request,[targetOwner,'sessions',targetSession,'context','content']);
   return {status:response.status,cache:response.headers.get('cache-control'),...await response.json()};
  }
  return {...f,service,runtime,manager,s,ref,owner,call,input,async open(){handle=await runtime.restore(input);return handle;},async cleanup(){identity={user:{id:'admin',name:'admin'}};if(handle)await runtime.close(handle);f.close();}};
 }catch(error){if(handle)await runtime.close(handle);f?.close();throw error;}
 finally{Module._load=original;}
}
test('workspace assistant selection immediately updates context content without sending a message',async()=>{
 const f=await setup('workspace');
 const {service,owner,s}=f;
 try{
  const {leaseId}=await service.open(owner,s.id);
  const before=(await f.call()).data;
  assert.match(before.systemPrompt,/<workspace /);
  const selection=service.assistant(owner,s.id);
  const plain=await service.changeAssistant(owner,s.id,{assistantId:'agent_plain'},selection.writeETag,leaseId);
  const after=(await f.call()).data;
  assert.equal(after.systemPrompt,'');
  assert.deepEqual(after.messages,before.messages);
  await assert.rejects(service.changeAssistant(owner,s.id,{assistantId:'agent_default'},selection.writeETag,leaseId),{code:'WRITE_CONFLICT'});
  assert.equal((await f.call()).data.systemPrompt,'');
  await service.changeAssistant(owner,s.id,{assistantId:'agent_default'},plain.writeETag,leaseId);
  assert.equal((await f.call()).data.systemPrompt,before.systemPrompt);
 }finally{await service.end(owner,s.id);await f.cleanup();}
});
for(const mode of ['project','workspace']){
 test(`${mode} context content HTTP validates identity, ownership and live availability without restoring`,{timeout:10000},async()=>{
  const f=await setup(mode);
  try{
   let restores=0;f.runtime.restore=async()=>{restores++;throw Error('unexpected restore');};
   const before=fs.readFileSync(f.ref.sessionFile,'utf8');
   const cold=await f.call();assert.equal(cold.status,409);assert.equal(cold.error.code,'RUNTIME_NOT_OPEN');
   assert.equal((await f.call('foreign')).status,404);assert.equal((await f.call(f.owner,'missing')).status,404);
   identity=null;assert.equal((await f.call()).status,401);
   identity={user:{id:'guest',name:'guest',projectIds:[],workspaceIds:[]}};assert.equal((await f.call()).status,404);
   assert.equal(restores,0);assert.equal(f.runtime.getHandle(f.s.id),undefined);
   assert.equal(fs.readFileSync(f.ref.sessionFile,'utf8'),before);
  }finally{await f.cleanup();}
 });
 test(`${mode} context content HTTP preserves full SDK state, reads during runs and follows compaction/clear`,{timeout:10000},async()=>{
  const f=await setup(mode);
  try{
   const handle=await f.open(),session=handle.session;
   const tool={name:'context_fixture',label:'Fixture',description:'exact description',parameters:{type:'object',properties:{path:{type:'string'}}},execute(){throw Error('must not execute');}};
   session.agent.state.tools=[tool];
   session.agent.state.messages.push({role:'assistant',content:[{type:'thinking',thinking:'original reasoning'},{type:'toolCall',id:'call',name:'context_fixture',arguments:{path:'/original/path'}}],timestamp:Date.now()});
   session.agent.state.messages.push({role:'toolResult',toolCallId:'call',toolName:'context_fixture',content:[{type:'text',text:'original tool result secret'}],isError:false,timestamp:Date.now()});
   const before=fs.readFileSync(f.ref.sessionFile,'utf8'),messages=structuredClone(session.messages),prompt=session.systemPrompt;
   const totalRows=()=>JSON.stringify(f.db.prepare('SELECT * FROM '+(mode==='project'?'sessions':'workspace_sessions')).all());const rows=totalRows();
   for(const name of ['send','restore','inspect','refreshModel'])f.runtime[name]=()=>{throw Error('read called '+name);};
   const response=await f.call();assert.equal(response.status,200,JSON.stringify(response));assert.equal(response.cache,'no-store');
   assert(prompt.includes('<docs>'));assert(response.data.systemPrompt.includes('<rules>'));assert(response.data.systemPrompt.includes('<tools>'));assert(!response.data.systemPrompt.includes('<docs>'));assert.deepEqual(response.data.messages,messages);assert.deepEqual(response.data.tools,[{name:tool.name,description:tool.description,parameters:tool.parameters}]);assert.equal(response.data.activity,'idle');assert(!Number.isNaN(Date.parse(response.data.readAt)));
   response.data.messages.length=0;const copied=f.runtime.readContextContent(f.s.id);copied.tools[0].parameters.properties.path.type='number';assert.deepEqual(session.messages,messages);assert.equal(tool.parameters.properties.path.type,'string');
   Object.defineProperty(session,'isIdle',{configurable:true,value:false});assert.equal((await f.call()).data.activity,'running');
   Object.defineProperty(session,'isCompacting',{configurable:true,value:true});assert.equal((await f.call()).data.activity,'compacting');
   delete session.isIdle;delete session.isCompacting;
   assert.equal(totalRows(),rows);assert.equal(fs.readFileSync(f.ref.sessionFile,'utf8'),before);
   const firstKept=handle.manager.appendMessage({role:'user',content:'kept message',timestamp:Date.now()});
   handle.manager.appendCompaction('summary of old message',firstKept,1000);session.refreshContext();
   const entries=JSON.parse(JSON.stringify(handle.manager.getEntries()));const compacted=await f.call();assert.deepEqual(compacted.data.messages,session.messages);assert(JSON.stringify(compacted.data.messages).includes('summary of old message'));assert(!compacted.data.messages.some(m=>m.content==='old message'));
   await f.runtime.clearContext(handle);
   const cleared=await f.call();assert.deepEqual(cleared.data.messages,session.messages);assert(!cleared.data.messages.some(m=>m.role==='user'));assert.deepEqual(handle.manager.getEntries().slice(0,entries.length),entries);
   assert.equal(handle.manager.getSessionId(),f.ref.sessionId);assert.equal(handle.manager.getSessionFile(),f.ref.sessionFile);
  }finally{await f.cleanup();}
 });
}
