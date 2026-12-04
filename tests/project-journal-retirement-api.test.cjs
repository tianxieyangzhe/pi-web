require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const {DomainError}=require('../src/domain/errors.ts');
const {createProjectSessionService}=require('../src/application/project-session-service.ts');
const {createSessionToolsService}=require('../src/application/session-tools-service.ts');
const {createNativeContextService}=require('../src/application/native-context-service.ts');

function setup(t){
 const f=require('./workspace-fixture.cjs').fixture();t.after(()=>f.close());
 const projects=require('../src/infrastructure/database/project-repository.ts').createProjectRepository(f.db);
 const sessions=require('../src/infrastructure/database/session-repository.ts').createSessionRepository(f.db);
 const project=projects.create({name:'P',rootPath:f.a,kind:'code',status:'active',description:null});
 const legacy=path.join(f.root,'project-session-operations');fs.mkdirSync(legacy);fs.writeFileSync(path.join(legacy,'broken.jsonl'),'invalid old evidence');
 const trap=new Proxy({}, {get(){throw Error('retired journal accessed');}});
 const catalog={getAgentVersion(){throw Error('unexpected role');}};
 const calls={opens:0,sends:0,models:0,interrupts:0,clears:0};let settled;
 const handle={};
 const runtime={
  getHandle:()=>handle,
  models:async()=>({current:null,models:[],defaults:{},sources:{},canSwitch:true,unavailableReason:null}),
  switchModel:async()=>{calls.models++;},inspect:async()=>({canClear:true,canCompact:true}),
  clearContext:async()=>{calls.clears++;},compact:async()=>{},cancelCompaction(){},
 };
 const execution={hasLease:()=>true,assertLease(_id,lease){if(lease!=='lease')throw new DomainError('RUNTIME_NOT_OPEN','expired',409,true);},
  open:async()=>{calls.opens++;return {leaseId:'lease',status:'ready',outcome:null};},
  accept(id,_text,_refs,callback){calls.sends++;settled=callback;return {accepted:true,sessionId:id};},
  interrupt:async()=>{calls.interrupts++;},restore:async id=>sessions.get(id),
 };
 const listing=createProjectSessionService({projects,sessions,operations:trap,hasLease:()=>true});
 const tools=createSessionToolsService({projects,sessions,operations:trap,runtime,execution,assertWritable(){},present:listing.present,catalog});
 const context=createNativeContextService({projects,sessions,operations:trap,runtime,assertWritable(){},assertLease:execution.assertLease});
 return {...f,projects,sessions,project,legacy,listing,tools,context,calls,settle:error=>settled?.(error)};
}

test('project creation, listing and open ignore corrupted retired journal and expose no pending state',async t=>{
 const f=setup(t);const before=fs.readFileSync(path.join(f.legacy,'broken.jsonl'));
 const a=f.listing.create(f.project.id,{purpose:'original'},'create');
 assert.equal(f.listing.create(f.project.id,{purpose:'original'},'create').id,a.id);
 assert.throws(()=>f.listing.create(f.project.id,{purpose:'changed'},'create'),e=>e.code==='IDEMPOTENCY_CONFLICT');
 const [row]=f.listing.list(f.project.id);
 assert(!('pendingOperations' in row));assert.equal(row.allowedActions.send.allowed,true);
 assert.equal((await f.tools.open(f.project.id,a.id,'open')).status,'ready');
 assert.equal(f.calls.opens,1);
 await assert.rejects(f.tools.open('foreign',a.id,'open'),e=>e.code==='NOT_FOUND');
 assert(fs.readFileSync(path.join(f.legacy,'broken.jsonl')).equals(before));
 assert.deepEqual(fs.readdirSync(f.legacy),['broken.jsonl']);
});

test('project messages and model changes use process-only duplicate protection and failures never lock future keys',async t=>{
 const f=setup(t),s=f.listing.create(f.project.id,{},'create');
 const body={content:'hello'};
 assert.equal((await f.tools.accept(f.project.id,s.id,body,'message','lease')).accepted,true);
 assert.equal((await f.tools.accept(f.project.id,s.id,body,'message','lease')).accepted,true);
 assert.equal(f.calls.sends,1);
 assert.throws(()=>f.tools.accept(f.project.id,s.id,{content:'different'},'message','lease'),e=>e.code==='IDEMPOTENCY_CONFLICT');
 f.settle(new Error('provider interrupted'));
 assert.equal((await f.tools.accept(f.project.id,s.id,body,'next','lease')).accepted,true);
 const target={provider:'fixture',modelId:'fixture'};
 await f.tools.switchModel(f.project.id,s.id,target,'model','lease');
 await f.tools.switchModel(f.project.id,s.id,target,'model','lease');
 assert.equal(f.calls.models,1);
 assert.equal((await f.tools.models(f.project.id,s.id,'lease')).canSwitch,true);
 assert.throws(()=>f.tools.switchModel(f.project.id,s.id,target,'expired','bad'),e=>e.code==='RUNTIME_NOT_OPEN');
 await f.tools.interrupt(f.project.id,s.id,'stop');assert.equal(f.calls.interrupts,1);
 assert.deepEqual(fs.readdirSync(f.legacy),['broken.jsonl']);
});

test('project context clear preserves lease and mutual exclusion without writing recovery evidence',async t=>{
 const f=setup(t),s=f.listing.create(f.project.id,{},'create');
 await f.context.clear(f.project.id,s.id,'clear','lease');
 await f.context.clear(f.project.id,s.id,'clear','lease');assert.equal(f.calls.clears,1);
 await assert.rejects(f.context.clear(f.project.id,s.id,'other','bad'),e=>e.code==='RUNTIME_NOT_OPEN');
 const locks=require('../src/application/session-lock.ts').sessionLocks;
 locks.add(s.id);
 try{await assert.rejects(f.context.clear(f.project.id,s.id,'busy','lease'),e=>e.code==='SESSION_BUSY');}finally{locks.delete(s.id);}
 assert.deepEqual(fs.readdirSync(f.legacy),['broken.jsonl']);
});

test('retired project recovery HTTP endpoints return 404 without reading evidence',async()=>{
 const original=Module._load;let action;
 const location=require.resolve('../src/shared/protocol/project-session-api.server.ts');delete require.cache[location];
 Module._load=function(name,...args){
  if(name==='@/bootstrap/composition-root.server')return {services:{projectSessions:{get(){return {id:'s'};}}}};
  if(name==='@/application/user-actor')return {withUserRequest:(_request,run)=>run()};
  return original.call(this,name,...args);
 };
 try{action=require(location).projectSessionAction;}finally{Module._load=original;delete require.cache[location];}
 const response=await action(new Request('http://localhost/api/recover',{method:'POST',body:'{}'}),{params:Promise.resolve({projectId:'p',sessionId:'s'})},'recover');
 assert.equal(response.status,404);
 const retired=require('../src/app/api/projects/[projectId]/session-requests/[operationId]/recover/route.ts');
 assert.equal(retired.POST().status,404);
});


test('Workspace ignores retired evidence and never creates request sidecars',async t=>{
 const f=require('./workspace-fixture.cjs').fixture();t.after(()=>f.close());
 const w=await f.service.save(null,{name:'W',projects:[{rootPath:f.a}],defaultProjectIndex:0},'w');
 const s=f.service.createSession(w.id,{},'s'),opened=await f.service.open(w.id,s.id);
 const legacy=path.join(f.root,s.id+'.jsonl.workspace-requests.jsonl');fs.writeFileSync(legacy,'broken retired receipt');
 // Historic fixtures remain present, but have no role in current permissions.
 f.persisted.set(s.id,[{type:'workspace_request',data:{key:'orphan',hash:'orphan'}}]);
 assert.equal((await f.service.open(w.id,s.id)).status,'ready');
 await f.service.accept(w.id,s.id,{content:'continue'},'send',opened.leaseId);
 f.finish();await new Promise(setImmediate);await new Promise(setImmediate);
 assert.equal(f.sent.length,1);assert.equal(f.persisted.get(s.id).length,1);
 assert.equal(fs.readFileSync(legacy,'utf8'),'broken retired receipt');
 assert.equal(f.service.session(w.id,s.id).allowedActions.includes('send'),true);
 assert.equal(typeof f.service.recover,'undefined');
 await f.service.deleteSession(w.id,s.id);
});
