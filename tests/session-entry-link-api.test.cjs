require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {fixture}=require('./workspace-fixture.cjs');
const {createSessionExecutionService}=require('../src/application/session-execution-service.ts');
const {createWorkspaceService}=require('../src/application/workspace-service.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {workspaceDirectories}=require('../src/infrastructure/workspaces/directories.server.ts');
async function modules(){
 const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai'),original=Module._load;
 Module._load=function(n,...args){return n==='@earendil-works/pi-coding-agent'?pi:n==='@earendil-works/pi-ai'?ai:original.call(this,n,...args);};
 try{return {pi,ai,...require('../src/infrastructure/pi/pi-session-runtime.server.ts'),...require('./support/initialize-pi-session.ts')};}finally{Module._load=original;}
}
for(const scope of ['project','workspace'])for(const afterError of [false,true])test(`${scope} SSE links streamed assistant messages and native write/edit results to the final history${afterError?' after provider rejection':''}`,async()=>{
 const {pi,ai,PiSessionRuntime,initializeSession}=await modules(),f=fixture();
 const models=await pi.ModelRuntime.create({credentials:{async read(){},async list(){return []},async modify(){},async delete(){}},modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
 const protocol=scope==='project'?'openai-completions':'openai-responses';
 models.registerProvider('fake',{name:'fake',baseUrl:'http://localhost',apiKey:'fake',api:protocol,models:[{id:'fake',name:'fake',reasoning:true,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}]});
 const runtime=new PiSessionRuntime(async()=>({runtime:models,defaults:{provider:'fake',modelId:'fake'}}));
 let id,service,owner,lease,disconnect,reconnectDisconnect;
 try{
  const cwd=fs.realpathSync(f.a),manager=initializeSession('entry-link-'+scope,cwd,f.root),ref={kind:'pi',sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),cwd};
  if(scope==='project'){
   const projects=createProjectRepository(f.db),sessions=createSessionRepository(f.db);
   const p=projects.create({name:'P',description:null,kind:'code',rootPath:cwd,status:'active'});
   const s=sessions.create({projectId:p.id,purpose:'',agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]});id=s.id;owner=p.id;sessions.setNativeRefIfAbsent(id,ref);
   service=createSessionExecutionService({sessions,projects,catalog:{getAgent:()=>({id:'agent_default',name:'Default',status:'active',scope:'builtin',promptMode:'default',basePrompt:'',workspaceContent:[],projectContents:[]})},runtime});lease=await service.open(id,'open');
  }else{
   service=createWorkspaceService({repository:f.repository,directories:workspaceDirectories,runtime});
   const w=await service.save(null,{name:'W',projects:[{rootPath:cwd}]},'w');owner=w.id;id=service.createSession(owner,{},'s').id;f.repository.bindNative(owner,id,ref);lease=await service.open(owner,id);
  }
  const events=[];let finish;
  let completed=new Promise(resolve=>{finish=resolve;});
  disconnect=service.events.subscribe(id,lease.leaseId,frame=>{if(frame.event==='message'){events.push(frame.data);if(['complete','error'].includes(frame.data.type))finish();}},()=>{});
  const h=runtime.getHandle(id);let step=0;
  const reasoning=protocol==='openai-responses'?{reasoning:{effort:'none'}}:{reasoning_effort:'none'};
  const request={model:'fake',tools:[]};
  h.session.setThinkingLevel('off');
  assert.deepEqual(await h.session.extensionRunner.emitBeforeProviderRequest({...request,...reasoning}),request);
  h.session.setThinkingLevel('medium');
  const enabled=protocol==='openai-responses'?{reasoning:{effort:'medium'}}:{reasoning_effort:'medium'};
  assert.deepEqual(await h.session.extensionRunner.emitBeforeProviderRequest({...request,...enabled}),{...request,...enabled});
  if(afterError){
   h.session.agent.streamFunction=()=>{
    const stream=ai.createAssistantMessageEventStream(),message={role:'assistant',content:[],api:protocol,provider:'fake',model:'fake',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'error',errorMessage:'API error (402): insufficient_quota',timestamp:Date.now()};
    stream.push({type:'error',reason:'error',error:message});stream.end();return stream;
   };
   if(scope==='project'){for await(const event of service.send(id,'rejected request','project_write')){}}
   else{await service.accept(owner,id,{content:'rejected request'},'rejected',lease.leaseId);await completed;}
   await new Promise(setImmediate);
   const start=events.find(e=>e.type==='message_start'&&e.payload.message.role==='assistant');
   assert(start,'provider rejection must still identify its native message');
   const links=events.filter(e=>e.type==='entry_link'&&e.temporaryId===start.temporaryId);
   assert.equal(links.length,1,'failed message must have exactly one native link');
   const failed=await runtime.readTree(h.input);
   assert.equal(failed.entries.find(({entry})=>entry.id===links[0].entryId)?.entry.message.errorMessage,'API error (402): insufficient_quota');
   events.length=0;completed=new Promise(resolve=>{finish=resolve;});
  }
  const interruptedEvents=[];
  let interrupted=false;
  const reconnectLease=scope==='project'?await service.open(id,'reconnect-open'):await service.open(owner,id);
  reconnectDisconnect=service.events.subscribe(id,reconnectLease.leaseId,frame=>{
   if(frame.event!=='message')return;
   interruptedEvents.push(frame.data);
   if(frame.data.type==='message_update'&&!interrupted){interrupted=true;reconnectDisconnect();}
  },()=>{});
  h.session.agent.streamFunction=()=>{
   const i=step++,content=i===0?[{type:'text',text:'Creating file'},{type:'toolCall',id:'write-file',name:'write',arguments:{path:'result.txt',content:'before'}}]:i===1?[{type:'text',text:'Editing file'},{type:'toolCall',id:'edit-file',name:'edit',arguments:{path:'result.txt',oldText:'before',newText:'after'}}]:[{type:'text',text:'Finished'}];
   const message={role:'assistant',content,api:protocol,provider:'fake',model:'fake',usage:{input:10,output:5,cacheRead:3,cacheWrite:2,totalTokens:20,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:i<2?'toolUse':'stop',timestamp:Date.now()};
   const stream=ai.createAssistantMessageEventStream();
   stream.push({type:'start',partial:{...message,content:[]}});
   stream.push({type:'text_delta',contentIndex:0,delta:content[0].text,partial:message});
   stream.push({type:'done',reason:message.stopReason,message});stream.end();return stream;
  };
  const metrics=[];
  if(scope==='project'){
   for await(const event of service.send(id,'create and edit result.txt','project_write')){assert.notEqual(event.type,'error');if(event.type==='run_metrics')metrics.push(event);}
  }else{await service.accept(owner,id,{content:'create and edit result.txt'},'message',lease.leaseId);await completed;}
  await new Promise(setImmediate);
  assert.equal(fs.readFileSync(path.join(cwd,'result.txt'),'utf8'),'after');
  assert(!events.some(e=>e.type==='error'));
  if(scope==='workspace')metrics.push(...events.filter(e=>e.type==='run_metrics').map(e=>e.payload));
  assert.equal(metrics.length,1,'tool loop emits one root-run summary');
  assert.equal(metrics[0].totalTokens,60);
  assert.equal(metrics[0].input,30);
  assert.equal(metrics[0].output,15);
  assert.equal(metrics[0].complete,true);
  const tree=await runtime.readTree(h.input),entries=new Map(tree.entries.map(({entry})=>[entry.id,entry]));
  const starts=events.filter(e=>e.type==='message_start'&&['assistant','toolResult'].includes(e.payload.message.role));
  assert.equal(starts.filter(e=>e.payload.message.role==='assistant').length,3);
  assert.equal(starts.filter(e=>e.payload.message.role==='toolResult').length,2);
  for(const start of starts){
   const links=events.filter(e=>e.type==='entry_link'&&e.temporaryId===start.temporaryId&&e.runId===start.runId);
   assert.equal(links.length,1,`Missing or duplicate link for ${start.payload.message.role} ${start.temporaryId}`);
   assert.equal(entries.get(links[0].entryId)?.message.role,start.payload.message.role);
  }
  assert.equal(interrupted,true);
  const interruptedStart=interruptedEvents.find(e=>e.type==='message_start'&&e.payload.message.role==='assistant');
  assert(interruptedStart);
  assert(!interruptedEvents.some(e=>e.type==='entry_link'&&e.temporaryId===interruptedStart.temporaryId),'disconnected subscriber misses the original link');
  const resumedLease=scope==='project'?await service.open(id,'reconnected'):await service.open(owner,id);
  const resumed=[];
  reconnectDisconnect=service.events.subscribe(id,resumedLease.leaseId,frame=>resumed.push(frame),()=>{});
  assert.equal(resumed[0].event,'ready');
  const recovered=resumed.filter(frame=>frame.event==='message'&&frame.data.type==='entry_link'&&frame.data.temporaryId===interruptedStart.temporaryId);
  assert.equal(recovered.length,1,'reconnect must recover the missed native identity');
  assert.equal(recovered[0].data.runId,null);
  assert.equal(recovered[0].data.sequence,null);
  assert.equal(entries.get(recovered[0].data.entryId)?.message.content[0].text,'Creating file');
  const readMessages=()=>scope==='project'?service.messages(id):service.messages(owner,id);
  const nativeTotal=h.session.getSessionStats().tokens.total;
  assert.equal(nativeTotal,60);
  assert.deepEqual((await readMessages()).tokenUsage,{totalTokens:nativeTotal,complete:!afterError});
  if(scope==='workspace')assert.deepEqual((await readMessages()).latestRunUsage,{totalTokens:60,complete:true},'native request boundaries include all three model calls');
  await runtime.close(h);
  assert.deepEqual((await readMessages()).tokenUsage,{totalTokens:nativeTotal,complete:!afterError},'cold history uses the same total as Pi');
  if(scope==='workspace')assert.deepEqual((await readMessages()).latestRunUsage,{totalTokens:60,complete:true},'cold reads derive the latest root from native usage');
 }finally{
  reconnectDisconnect?.();disconnect?.();const h=runtime.getHandle(id);if(h)await runtime.close(h);f.close();
 }
});
