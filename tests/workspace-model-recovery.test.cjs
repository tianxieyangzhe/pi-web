require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./workspace-fixture.cjs');
const {DomainError}=require('../src/domain/errors.ts');
const {createWorkspaceApi}=require('./support/controlled-workspace-api.cjs');
async function setup(t){
 const f=fixture();t.after(()=>f.close());
 const w=await f.service.save(null,{name:'W',projects:[{rootPath:f.a}],defaultProjectIndex:0},'w');
 const s=f.service.createSession(w.id,{},'s');await f.service.open(w.id,s.id);
 let current={provider:'removed',modelId:'old'},calls=0;
 f.runtime.models=async()=>({current:{...current,available:current.provider!=='removed'},models:[],defaults:{},sources:{}});
 f.runtime.switchModel=async(_input,identity)=>{calls++;current=identity;};
 const lease=(await f.service.open(w.id,s.id)).leaseId;
 t.after(()=>f.service.close(s.id,lease));
 const api=createWorkspaceApi(f.service);
 const call=async(body,key='pick',owner=w.id,token=lease)=>{
  const response=await api(new Request('http://localhost/model',{method:'PUT',headers:{origin:'http://localhost','content-type':'application/json','idempotency-key':key,'x-session-lease-id':token},body:JSON.stringify(body)}),[owner,'sessions',s.id,'model']);
  assert.equal(response.headers.get('cache-control'),'no-store');return {status:response.status,...await response.json()};
 };
 return {...f,w,s,lease,call,calls:()=>calls};
}
test('Workspace model HTTP validates ownership, lease, thinking level and process-only request identity',async t=>{
 const f=await setup(t),before=f.repository.session(f.w.id,f.s.id),target={provider:'configured',modelId:'new',thinkingLevel:'high'};
 assert.equal((await f.call(target,'pick','outside')).status,404);
 assert.equal((await f.call(target,'pick',f.w.id,'expired')).status,409);
 assert.equal((await f.call({...target,extra:true})).status,400);
 assert.equal((await f.call({...target,thinkingLevel:'invalid'})).status,400);
 assert.equal((await f.call(target,'')).status,400);
 assert.equal((await f.call(target)).status,200);assert.equal(f.calls(),1);
 assert.equal((await f.call(target)).status,200);assert.equal(f.calls(),1);
 assert.equal((await f.call({...target,thinkingLevel:'low'})).status,409);
 assert.deepEqual(f.repository.session(f.w.id,f.s.id),before);
 assert.equal((await f.service.models(f.w.id,f.s.id,f.lease)).current.thinkingLevel,'high');
});
test('Workspace model failure returns its error without creating a recovery gate, and fresh intent may proceed',async t=>{
 const f=await setup(t),target={provider:'configured',modelId:'new'},original=f.runtime.switchModel;let calls=0;
 f.runtime.switchModel=async()=>{calls++;throw new DomainError('MODEL_UNAVAILABLE','controlled rejection',409,true);};
 assert.equal((await f.call(target)).error.code,'MODEL_UNAVAILABLE');
 assert.equal((await f.call(target)).error.code,'MODEL_UNAVAILABLE');assert.equal(calls,1);
 assert.equal((await f.service.models(f.w.id,f.s.id,f.lease)).canSwitch,true);
 f.runtime.switchModel=original;assert.equal((await f.call(target,'fresh')).status,200);assert.equal(f.calls(),1);
 const api=createWorkspaceApi(f.service),retired=await api(new Request('http://localhost/recover',{method:'POST',headers:{origin:'http://localhost'},body:'{}'}),[f.w.id,'sessions',f.s.id,'recover']);
 assert.equal(retired.status,404);
});
test('Workspace model mutation reserves its session until completion and deletion waits for it',async t=>{
 const f=await setup(t),target={provider:'configured',modelId:'new'};let release,entered;
 const started=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
 f.runtime.switchModel=async()=>{entered();await gate;};
 const work=f.service.switchModel(f.w.id,f.s.id,target,'pending',f.lease);await started;
 for(const mutation of [()=>f.service.open(f.w.id,f.s.id),()=>f.service.accept(f.w.id,f.s.id,{content:'x'},'m',f.lease),()=>f.service.compact(f.w.id,f.s.id)])await assert.rejects(mutation,e=>e.code==='SESSION_BUSY');
 const duplicate=f.service.switchModel(f.w.id,f.s.id,target,'pending',f.lease);
 let deleted=false;const deletion=f.service.deleteSession(f.w.id,f.s.id).then(()=>{deleted=true;});
 await new Promise(setImmediate);assert.equal(deleted,false);release();
 await Promise.allSettled([work,duplicate]);await deletion;assert.equal(deleted,true);
});
