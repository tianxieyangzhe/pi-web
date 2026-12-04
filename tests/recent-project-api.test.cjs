require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
let identity={user:{name:'admin'}},root,service;
const original=Module._load;
Module._load=function(name,...args){
 if(name==='@/bootstrap/users.server')return {getUserAuth:()=>({authenticate:()=>identity})};
 if(name==='@/infrastructure/auth/user-settings.server')return {getUserSettings:()=>({guestMode:true})};
 if(name==='@/infrastructure/application-config-root')return {get applicationConfigRoot(){return root;}};
 if(name==='@/bootstrap/recent-project.server')return {get recentProjectService(){return service;}};
 return original.call(this,name,...args);
};
const {fixture}=require('./workspace-fixture.cjs');
const {createRecentProjectService}=require('../src/application/recent-project-service.ts');
const {prepareRecentProject}=require('../src/infrastructure/database/recent-project.server.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createAgentRepository}=require('../src/infrastructure/database/agent-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createCatalogService}=require('../src/application/catalog-service.ts');
const {createProjectSessionService}=require('../src/application/project-session-service.ts');
const {requireRole}=require('../src/domain/agent-definition.ts');
const {bindIdentity}=require('../src/application/user-actor.ts');
const {POST}=require('../src/app/api/recent-project/route.ts');
Module._load=original;
function setup(){
 const f=fixture(),old=process.env.AI_WORKSPACE_AGENT_DIR;root=fs.realpathSync(f.root);process.env.AI_WORKSPACE_AGENT_DIR=path.join(root,'agents');identity={user:{name:'admin'}};
 const projects=createProjectRepository(f.db),agents=createAgentRepository(f.db),sessions=createSessionRepository(f.db);
 const catalog=createCatalogService({projects,agents,mcps:{},normalizeProjectRoot:p=>p});
 const prepare=(startup=root)=>{prepareRecentProject(f.db,startup,()=>{});return catalog.presentProject(projects.get('project_daily'));};
 service=createRecentProjectService(prepare);
 const sessionApi=createProjectSessionService({projects,sessions,role:(id,p)=>requireRole(catalog.getAgent(id),'project',p)});
 return {...f,projects,agents,sessions,catalog,prepare,sessionApi,cleanup(){f.close();if(old===undefined)delete process.env.AI_WORKSPACE_AGENT_DIR;else process.env.AI_WORKSPACE_AGENT_DIR=old;}};
}
async function post(body={}){const r=await POST(new Request('http://localhost/api/recent-project',{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost'},body:JSON.stringify(body)}));return {status:r.status,...await r.json()};}
test('recent project HTTP prepares once, preserves cwd and protects preset resources',{timeout:10000},async()=>{
 const f=setup();try{
  identity=null;assert.equal((await post()).status,401);assert.equal(fs.existsSync(path.join(root,'daily')),false);
  identity={user:{name:'guest',projectIds:[],workspaceIds:[]}};assert.equal((await post()).status,403);assert.equal(f.projects.get('project_daily'),null);
  identity={user:{name:'admin'}};assert.equal((await post({path:'/bad'})).status,400);
  const first=await post();assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.data.isRecent,true);assert.equal(first.data.rootPath,path.join(root,'daily'));
  const agent=f.agents.get('agent_plain'),bytes=fs.readFileSync(path.join(root,'agents/agent_plain/1/definition.json'));assert.equal(agent.definition.systemPromptMode,'empty');assert.equal(agent.definition.systemPrompt,'');
  assert.deepEqual((await post()).data,first.data);f.prepare(f.a);assert.equal(f.projects.get('project_daily').rootPath,first.data.rootPath);assert.deepEqual(fs.readFileSync(path.join(root,'agents/agent_plain/1/definition.json')),bytes);
  assert.equal(f.db.prepare("SELECT count(*) n FROM projects WHERE id='project_daily'").get().n,1);assert.equal(f.sessions.listForProject('project_daily').length,0);
  for(const action of [()=>f.catalog.updateProject('project_daily',{name:'other'}),()=>f.catalog.deleteProject('project_daily'),()=>f.catalog.updateAgent('agent_plain',{}),()=>f.catalog.deleteAgent('agent_plain')])assert.throws(action,e=>e.code==='PRESET_READ_ONLY');
  const s=f.sessionApi.create('project_daily',{},'one');assert.equal(s.agentId,'agent_plain');assert.equal(f.sessions.get(s.id).agentSnapshot.definition.systemPromptMode,'empty');assert.equal(f.sessionApi.create('project_daily',{},'one').id,s.id);
  const custom=f.catalog.createAgent({name:'Custom',kind:'project',definition:{format:4,scope:'global',source:null,systemPromptMode:'replace',systemPrompt:'CUSTOM'}});assert.equal(f.sessionApi.create('project_daily',{agentId:custom.id},'two').agentId,custom.id);
  assert.throws(()=>bindIdentity({user:{name:'guest',projectIds:[],workspaceIds:[]}},()=>f.sessionApi.list('project_daily')),e=>e.code==='NOT_FOUND');
  assert.equal(bindIdentity({user:{name:'guest',projectIds:['project_daily'],workspaceIds:[]}},()=>f.sessionApi.create('project_daily',{},'guest')).agentId,'agent_plain');
  assert.equal(f.catalog.presentAgent(agent).readOnly,true);
  f.db.prepare("UPDATE agents SET name='Conflicting' WHERE id='agent_plain'").run();assert.equal((await post()).error.code,'PRESET_CONFLICT');assert.equal(f.db.prepare("SELECT name FROM agents WHERE id='agent_plain'").get().name,'Conflicting');assert.deepEqual(fs.readFileSync(path.join(root,'agents/agent_plain/1/definition.json')),bytes);
 }finally{f.cleanup();}
});
test('recent preparation rejects unsafe directories, conflicts and incompatible schema without rewriting history',async()=>{
 const f=setup();try{
  fs.symlinkSync(f.a,path.join(root,'daily'));let r=await post();assert.equal(r.status,409);assert.equal(r.error.code,'ROOT_UNAVAILABLE');assert.equal(f.projects.get('project_daily'),null);fs.unlinkSync(path.join(root,'daily'));
  fs.mkdirSync(path.join(root,'daily'));const p=f.projects.create({name:'Existing',description:null,kind:'general',rootPath:path.join(root,'daily'),status:'active'});r=await post();assert.equal(r.error.code,'PRESET_CONFLICT');assert.equal(f.projects.get(p.id).name,'Existing');assert.equal(f.agents.get('agent_plain'),null);
  assert.throws(()=>prepareRecentProject(f.db,root,()=>{throw Error('read-only schema');}),/read-only schema/);
 }finally{f.cleanup();}
});
test('project session execution sends truly empty prompts, retains tools and supports switching and restoration',{timeout:20000},async()=>{
 const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai');let PiSessionRuntime,initializeSession;
 Module._load=function(name,...args){return name==='@earendil-works/pi-coding-agent'?pi:name==='@earendil-works/pi-ai'?ai:original.call(this,name,...args);};
 try{({PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts'));({initializeSession}=require('./support/initialize-pi-session.ts'));}finally{Module._load=original;}
 const f=setup();let handle;
 try{
  f.prepare();const s=f.sessionApi.create('project_daily',{},'runtime'),saved=f.sessions.get(s.id),cwd=f.projects.get('project_daily').rootPath;
  const modelRuntime=await pi.ModelRuntime.create({credentials:{async read(){},async list(){return [];},async modify(){},async delete(){}},modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
  modelRuntime.registerProvider('fake',{baseUrl:'http://localhost',apiKey:'fake',api:'openai-completions',models:[{id:'fake',name:'fake',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}]});
  const runtime=new PiSessionRuntime(async()=>({runtime:modelRuntime,model:modelRuntime.getModel('fake','fake')}));
  const manager=initializeSession(s.id,cwd,path.join(root,'native')),ref={kind:'pi',sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),cwd};
  const input={session:{...saved,nativeRef:ref},workingDirectory:cwd,projectSession:true};
  const assistants=require('../src/application/session-assistant-service.ts').createSessionAssistantAccess(require('../src/infrastructure/agents/session-assistant-store.server.ts').createSessionAssistantStore(path.join(root,'selections')),(id,r,h)=>f.agents.getVersion(id,r,h));
  const execution=require('../src/application/session-execution-service.ts').createSessionExecutionService({sessions:f.sessions,projects:f.projects,catalog:f.catalog,runtime,assistants});
  f.sessions.setNativeRefIfAbsent(s.id,ref);const lease=await execution.open(s.id,'open');handle=runtime.getHandle(s.id);
  let captured;
  function install(){handle.session.agent.streamFunction=(_model,context)=>{captured={prompt:ai.getCurrentSystemPrompt(context.messages),tools:ai.getCurrentTools(context.messages)};const stream=ai.createAssistantMessageEventStream();stream.push({type:'done',reason:'stop',message:{role:'assistant',content:[{type:'text',text:'ok'}],api:'openai-completions',provider:'fake',model:'fake',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'stop',timestamp:Date.now()}});stream.end();return stream;};}
  async function send(){for await(const event of execution.send(s.id,'hello'))assert.notEqual(event.type,'error',JSON.stringify(event));}
  install();await send();assert.equal(captured.prompt,'');assert(captured.tools.length>0);assert.equal(runtime.readContextContent(s.id).systemPrompt,'');
  function select(agent){execution.changeAssistant(s.id,{selection:{agentId:agent.id,revision:agent.revision,contentSha256:agent.contentSha256}},execution.assistant(s.id).writeETag,lease.leaseId);}
  const custom=f.catalog.createAgent({name:'Custom',kind:'project',definition:{format:4,scope:'global',source:null,systemPromptMode:'replace',systemPrompt:'CUSTOM'}});
  select(custom);await send();assert(captured.prompt.includes('CUSTOM'));
  select(f.agents.get('agent_plain'));await send();assert.equal(captured.prompt,'');
  await runtime.clearContext(handle);await send();assert.equal(captured.prompt,'');
  await runtime.close(handle);handle=await runtime.restore(input);install();await send();assert.equal(captured.prompt,'');assert.equal(handle.manager.getSessionId(),ref.sessionId);assert.equal(handle.manager.getCwd(),cwd);
 }finally{if(handle)await handle.session.dispose();f.cleanup();}
});
