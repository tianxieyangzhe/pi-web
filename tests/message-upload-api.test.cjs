require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const settings=require.resolve('../src/infrastructure/auth/user-settings.server.ts');
require.cache[settings]={id:settings,filename:settings,loaded:true,exports:{getUserSettings:()=>({guestMode:false})}};
const {parseMessageReferences}=require('../src/domain/message-references.ts');
const {MAX_MESSAGE_BODY_BYTES}=require('../src/domain/message-reference-limits.ts');
let accepts=0,acceptedReferences;
function accept(_owner,_id,body){acceptedReferences=parseMessageReferences(body.references);accepts++;return {accepted:true,sessionId:'s'};}
const root=require.resolve('../src/bootstrap/composition-root.server.ts');
require.cache[root]={id:root,filename:root,loaded:true,exports:{services:{projectSessions:{get(){}},sessionTools:{accept}}}};
const {POST}=require('../src/app/api/projects/[projectId]/sessions/[sessionId]/messages/route.ts');
const {createWorkspaceApi}=require('../src/shared/protocol/workspace-api.server.ts');
const workspace=createWorkspaceApi({session(){},accept});
const endpoints=[request=>POST(request,{params:Promise.resolve({projectId:'p',sessionId:'s'})}),request=>workspace(request,['w','sessions','s','messages'])];
const req=(body,headers={})=>new Request('http://localhost',{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost',...headers},body:JSON.stringify(body)});
test('project and workspace message APIs accept payloads beyond the former JSON limit and reject invalid references',async()=>{
 const data=Buffer.alloc(10*1024*1024,65).toString('base64');
 for(const call of endpoints){
  const before=accepts;let response=await call(req({content:'hello',references:[{name:'large.txt',data}]}));assert.equal(response.status,202);assert.equal(accepts,before+1);
  response=await call(req({content:'hello',references:[{name:'x',data:'bad'}]}));assert.equal(response.status,400);assert.equal(accepts,before+1);
  response=await call(req({content:'hello'},{'content-length':String(MAX_MESSAGE_BODY_BYTES+1)}));assert.equal(response.status,413);assert.equal(accepts,before+1);
 }
});
test('project and workspace message APIs accept arbitrary file types and preserve original bytes',async()=>{
 const bytes=Buffer.from([0xd4,0xc3,0xb2,0xa1,0,0xff,0x80,0]);
 const references=['capture.pcap','capture.pcapng','unknown.bin','program.exe','mismatched.pdf','mismatched.docx','no-extension'].map(name=>({name,data:bytes.toString('base64')}));
 for(const call of endpoints){
  const before=accepts;
  const response=await call(req({content:'请分析这些文件',references}));
  assert.equal(response.status,202);assert.equal(accepts,before+1);
  assert.deepEqual(acceptedReferences,references.map(reference=>({type:'file',...reference})));
  const rejected=await call(req({content:'hello',references:[{name:'../capture.pcap',data:references[0].data}]}));
  assert.equal(rejected.status,400);assert.equal(accepts,before+1);
 }
});
test('message JSON budget covers base64 padding, maximum body text, and metadata',()=>{
 const base64=Math.ceil(50_000_000/3)*4;
 assert(MAX_MESSAGE_BODY_BYTES>base64+32*1024+10*4096*6);
});
test('JSON body limits streamed bytes without Content-Length before parsing',async()=>{
 const {jsonBody}=require('../src/shared/protocol/api.ts');let cancelled=false;
 const body=new ReadableStream({pull(c){c.enqueue(new Uint8Array(11));},cancel(){cancelled=true;}});
 const request=new Request('http://localhost',{method:'POST',body,duplex:'half'});
 await assert.rejects(()=>jsonBody(request,10),error=>error.status===413);assert.equal(cancelled,true);
});
