require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./workspace-fixture.cjs');
const {DomainError}=require('../src/domain/errors.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createSessionExecutionService}=require('../src/application/session-execution-service.ts');
const {createSessionToolsService}=require('../src/application/session-tools-service.ts');
const {createNativeContextService}=require('../src/application/native-context-service.ts');
const tick=()=>new Promise(setImmediate);
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
for (const mode of ['project','workspace']) test(`${mode} deletion ends subscribed leases with a deletion reason`,async t=>{
 const f=fixture({});t.after(()=>f.close());
 let service,owner,id,lease;
 if(mode==='workspace'){
  service=f.service;
  owner=(await service.save(null,{name:'W',projects:[{rootPath:f.a}]},'w')).id;
  id=service.createSession(owner,{},'s').id;
  lease=(await service.open(owner,id)).leaseId;
 }else{
  const projects=createProjectRepository(f.db),sessions=createSessionRepository(f.db);
  owner=projects.create({name:'P',description:null,kind:'code',rootPath:f.a,status:'active'}).id;
  id=sessions.create({projectId:owner,purpose:'test',agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]}).id;
  f.runtime.getHandle=()=>({});f.runtime.close=async()=>{};
  service=createSessionExecutionService({sessions,projects,runtime:f.runtime,catalog:{getAgent:()=>null,getMcp:()=>null}});
  lease=(await service.open(id,'open')).leaseId;
 }
 const frames=[];
 const unsubscribe=service.events.subscribe(id,lease,frame=>{if(frame.data.type==='session_closed')frames.push(frame.data.payload);},()=>frames.push('end'));
 try{
  await assert.rejects(service.deleteSession('wrong',id),{code:'NOT_FOUND'});
  assert.deepEqual(frames,[]);
  assert.deepEqual(await service.deleteSession(owner,id),{deleted:true,sessionId:id});
  assert.deepEqual(frames,[{status:'closed',reason:'deleted'},'end']);
  assert.throws(()=>service.events.subscribe(id,lease,()=>{},()=>{}));
 }finally{unsubscribe();}
});
async function setup(t,mode,prepareTools){
 const f=fixture({prepareTools});
 function watch(events,id,lease){
  const changes=[];
  t.after(events.subscribe(id,lease,frame=>{if(frame.event==='message'&&frame.data.type==='model_changed')changes.push(frame.data);},()=>{}));
  return changes;
 }
 let release;const model={provider:'fixture',modelId:'fixture'};
 const view={current:{...model,available:true},models:[],defaults:{},sources:{},canSwitch:true};
 Object.assign(f.runtime,{models:async()=>view,switchModel:async()=>{},inspect:async()=>({canCompact:true,canClear:true,compactionState:'idle',sessionState:'idle'}),clearContext:async()=>{}});
 let sendCount=0;
 f.runtime.send=async()=>{sendCount++;await new Promise((resolve,reject)=>{release={resolve,reject};});};
 const fail=async()=>{release.reject(Object.assign(new DomainError('MODEL_REQUEST_FAILED','controlled failure',503,true),{requestSettled:true}));await tick();await tick();};
 if(mode==='workspace'){
  const w=await f.service.save(null,{name:'W',projects:[{rootPath:f.a}]},'w');
  const s=f.service.createSession(w.id,{},'s'),opened=await f.service.open(w.id,s.id);
  t.after(async()=>{release?.resolve();await tick();await f.service.deleteSession(w.id,s.id);f.close();});
  return {changes:watch(f.service.events,s.id,opened.leaseId),accept:(body,key)=>Promise.resolve().then(()=>f.service.accept(w.id,s.id,body,key,opened.leaseId)),model:()=>f.service.switchModel(w.id,s.id,model,'model',opened.leaseId),clear:()=>f.service.clearContext(w.id,s.id,'clear',opened.leaseId),fail,sends:()=>sendCount};
 }
 const projects=createProjectRepository(f.db),sessions=createSessionRepository(f.db);
 const p=projects.create({name:'P',description:null,kind:'code',rootPath:f.a,status:'active'});
 const s=sessions.create({projectId:p.id,purpose:'test',agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]});
 f.runtime.getHandle=()=>({});f.runtime.refreshModel=async()=>{};f.runtime.close=async()=>{};
 const agents=require('../src/infrastructure/database/agent-repository.ts').createAgentRepository(f.db);
 const catalog={getAgent:id=>agents.get(id),getMcp:()=>null};
 const execution=createSessionExecutionService({sessions,projects,runtime:f.runtime,catalog});
 const opened=await execution.open(s.id,'open');
 const tools=createSessionToolsService({sessions,projects,runtime:f.runtime,execution,catalog,assertWritable(){},present:x=>x,prepareTools});
 const context=createNativeContextService({sessions,projects,runtime:f.runtime,assertWritable(){},assertLease:execution.assertLease});
 t.after(async()=>{release?.resolve();await tick();await execution.deleteSession(p.id,s.id);f.close();});
 return {changes:watch(execution.events,s.id,opened.leaseId),accept:(body,key)=>Promise.resolve().then(()=>tools.accept(p.id,s.id,body,key,opened.leaseId)),model:()=>tools.switchModel(p.id,s.id,model,'model',opened.leaseId),clear:()=>context.clear(p.id,s.id,'clear',opened.leaseId),fail,sends:()=>sendCount};
}
const body={content:'important input',toolOptions:{enabledTools:['read'],decisionEnabled:false}};
const tools={enabledTools:['read'],decisionEnabled:false};
for(const mode of ['project','workspace']){
 test(`${mode} model change reaches the subscription before any prompt and replay stays silent`,async t=>{
  const f=await setup(t,mode,async()=>tools);
  await f.model();
  assert.deepEqual(f.changes.map(event=>event.payload),[{type:'model_changed'}]);
  await f.model();
  assert.equal(f.changes.length,1);
  assert.equal(f.sends(),0);
 });
 test(`${mode} message acceptance waits for preparation and excludes other writes`,{timeout:5000},async t=>{
  const gate=deferred(),entered=deferred();let preparations=0;
  const f=await setup(t,mode,async()=>{preparations++;entered.resolve();await gate.promise;return tools;});
  const first=f.accept(body,'same');await entered.promise;
  let acknowledged=false;const duplicate=f.accept(body,'same').then(value=>{acknowledged=true;return value;});
  await tick();assert.equal(acknowledged,false);assert.equal(f.sends(),0);
  await assert.rejects(f.accept({...body,content:'other'},'same'),e=>e.code==='IDEMPOTENCY_CONFLICT');
  await assert.rejects(f.accept(body,'different'),e=>e.code==='SESSION_BUSY');
  await assert.rejects(Promise.resolve().then(()=>f.model()),e=>e.code==='SESSION_BUSY');
  assert.equal(f.changes.length,0);
  await assert.rejects(Promise.resolve().then(()=>f.clear()),e=>e.code==='SESSION_BUSY');
  gate.resolve();const [a,b]=await Promise.all([first,duplicate]);assert.equal(a.accepted,true);assert.deepEqual(a,b);
  await tick();assert.equal(preparations,1);assert.equal(f.sends(),1);
 });
 test(`${mode} preparation failure reaches both callers and permits a new request`,{timeout:5000},async t=>{
  const gate=deferred(),entered=deferred();let preparations=0;
  const f=await setup(t,mode,async()=>{preparations++;if(preparations===1){entered.resolve();await gate.promise;}return tools;});
  const first=f.accept(body,'same');const failedFirst=assert.rejects(first,e=>e.code==='TOOL_UNAVAILABLE');await entered.promise;
  const duplicate=f.accept(body,'same');const failedDuplicate=assert.rejects(duplicate,e=>e.code==='TOOL_UNAVAILABLE');
  gate.reject(new DomainError('TOOL_UNAVAILABLE','preparation failed',409,true));await Promise.all([failedFirst,failedDuplicate]);
  assert.equal(f.sends(),0);assert.equal(preparations,1);
  await assert.rejects(f.accept(body,'same'),e=>e.code==='TOOL_UNAVAILABLE');
  assert.equal((await f.accept(body,'new')).accepted,true);await tick();assert.equal(f.sends(),1);
 });
 test(`${mode} a failed accepted message never returns success for the same key or replays`,{timeout:5000},async t=>{
  const f=await setup(t,mode,async()=>tools);
  assert.equal((await f.accept(body,'same')).accepted,true);await tick();await f.fail();
  await assert.rejects(f.accept(body,'same'),e=>e.code==='MODEL_REQUEST_FAILED');assert.equal(f.sends(),1);
  assert.equal((await f.accept(body,'new')).accepted,true);await tick();assert.equal(f.sends(),2);
 });
}
