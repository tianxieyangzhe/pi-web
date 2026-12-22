require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const Database=require('better-sqlite3');
const {DomainError}=require('../src/domain/errors.ts');
const {createSessionExecutionService}=require('../src/application/session-execution-service.ts');
const {createSessionToolsService}=require('../src/application/session-tools-service.ts');
const {sessionLocks}=require('../src/application/session-lock.ts');
const {prepareToolRun}=require('../src/bootstrap/tool-configuration.server.ts');
async function fixture(imageBase){
 const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai'),load=Module._load;
 Module._load=function(spec,...args){return spec==='@earendil-works/pi-coding-agent'?pi:spec==='@earendil-works/pi-ai'?ai:load.call(this,spec,...args);};
 let PiSessionRuntime,initializeSession;
 try{({PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts'));({initializeSession}=require('./support/initialize-pi-session.ts'));}finally{Module._load=load;}
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'model-failure-api-'))),db=new Database(':memory:');
 db.exec('CREATE TABLE sessions(id TEXT PRIMARY KEY,value TEXT NOT NULL)');
 const manager=initializeSession('model-failure',root,root),ref={kind:'pi',sessionId:manager.getSessionId(),sessionFile:manager.getSessionFile(),cwd:root};
 db.prepare('INSERT INTO sessions VALUES (?,?)').run('s',JSON.stringify({id:'s',projectId:'p',purpose:'Keep session',agentId:null,assistantConfiguration:null,mcpIds:[],state:'idle',nativeRef:ref}));
 const sessions={get(id){const row=db.prepare('SELECT value FROM sessions WHERE id=?').get(id);return row?JSON.parse(row.value):null;},create(input){const value={...input,id:input.stableId,state:'idle'};db.prepare('INSERT INTO sessions VALUES (?,?)').run(value.id,JSON.stringify(value));return value;},updateRuntime(id,patch){const value={...this.get(id),...patch};db.prepare('UPDATE sessions SET value=? WHERE id=?').run(JSON.stringify(value),id);return value;}};
 const modelRuntime=await pi.ModelRuntime.create({credentials:{async read(){},async list(){return [];},async modify(){},async delete(){}},modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
 modelRuntime.registerProvider('controlled',{baseUrl:'http://localhost',apiKey:'fake',api:'openai-completions',models:['bad','good'].map(id=>({id,name:id,reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}))});
 if(imageBase)modelRuntime.registerProvider('pictures',{baseUrl:imageBase,apiKey:'fake-image',api:'openai-images-v1',models:['picture','picture-default'].map(id=>({id,name:id,reasoning:false,input:['text','image'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:1000,maxTokens:100,...(id==='picture'?{samplingParams:{imageCapabilities:{generate:{n:{maximum:2},size:{values:['1536x1024']},output_format:true,output_compression:true},edit:{maskRef:true}}}}:{})}))});
 let imageModelId='picture';
 let available=true,blockedModel=null,streamCalls=0,errorText='API error (404): no route available for the requested model';
 const runtime=new PiSessionRuntime(async()=>({runtime:modelRuntime,defaults:{provider:'controlled',modelId:'bad'},models:available?modelRuntime.getModels().filter(model=>model.provider==='controlled'&&model.id!==blockedModel):[], imageDefault:imageBase?{provider:'pictures',modelId:imageModelId}:null, imageModels:imageBase?[modelRuntime.getModel('pictures',imageModelId)]:[], configuration:{models:'native',settings:'native'}}),undefined,undefined,path.join(root,'attachments'));
 const catalog={getAgent:()=>({id:'agent_default',name:'Default',status:'active',scope:'builtin',promptMode:'default',basePrompt:'',workspaceContent:[],projectContents:[]})};
 const projects={get:()=>({id:'p',name:'Project',status:'active',rootPath:root})},execution=createSessionExecutionService({sessions,projects,catalog,runtime});
 const tools=createSessionToolsService({sessions,projects,runtime,execution,prepareTools:prepareToolRun,assertWritable(){},present:value=>value,catalog});
 const opened=await tools.open('p','s','open'),lease=opened.leaseId;
 runtime.getHandle('s').session.agent.streamFunction=(model)=>{
  streamCalls++;const stream=ai.createAssistantMessageEventStream(),message={role:'assistant',content:errorText?[]:[{type:'text',text:'ok'}],api:model.api,provider:model.provider,model:model.id,usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:errorText?'error':'stop',errorMessage:errorText||undefined,timestamp:Date.now()};
  stream.push(errorText?{type:'error',reason:'error',error:message}:{type:'done',reason:'stop',message});stream.end();return stream;
 };
 async function settled(operationId){for(let i=0;i<300&&tools.running(operationId);i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(tools.running(operationId),false);return sessions.get('s');}
 return {root,db,ref,sessions,runtime,execution,tools,lease,settled,pi,ai,get streamCalls(){return streamCalls;},setImageModel:id=>{imageModelId=id;},setAvailable:value=>{available=value;},blockModel:id=>{blockedModel=id;},setError:value=>{errorText=value;},async close(){execution.close('s',lease);const h=runtime.getHandle('s');if(h)await runtime.close(h);sessionLocks.delete('s');db.close();fs.rmSync(root,{recursive:true,force:true});}};
}
test('message and model APIs settle a real controlled Pi provider rejection and permit changing models with the original lease',async()=>{
 const f=await fixture();
 try{
  const before=fs.readFileSync(f.ref.sessionFile,'utf8'),body={content:'Original message'};
  const accepted=await f.tools.accept('p','s',body,'bad-request',f.lease),record=await f.settled(accepted.operationId);
  assert.equal(f.sessions.get('s').state,'idle');assert.equal(f.streamCalls,1);
  const history=fs.readFileSync(f.ref.sessionFile,'utf8');assert(history.startsWith(before));assert(history.includes('no route available for the requested model'));
  assert.throws(()=>f.tools.accept('p','s',body,'bad-request',f.lease),{code:'MODEL_REQUEST_FAILED'});assert.equal(f.streamCalls,1);
  assert.equal((await f.tools.models('p','s',f.lease)).canSwitch,true);
  const changes=[];
  const unsubscribe=f.execution.events.subscribe('s',f.lease,frame=>{
   if(frame.data.type==='model_changed')changes.push(sessionLocks.has('s'));
  },()=>{});
  const switched=await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good'},'change',f.lease);
  assert.equal(switched.current.modelId,'good');assert.equal(switched.canSwitch,true);assert.equal(switched.unavailableReason,null);
  const repeated=await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good'},'change',f.lease);
  assert.equal(repeated.canSwitch,true);assert.equal(repeated.current.modelId,'good');
  const thinking=await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good',thinkingLevel:'off'},'thinking',f.lease);
  assert.deepEqual(changes,[false,false]); // One unlocked notification per distinct request.
  assert.equal(thinking.canSwitch,true);assert.equal(thinking.thinkingLevel,'off');assert.equal(thinking.current.modelId,'good');
  assert.equal((await f.tools.models('p','s',f.lease)).current.modelId,'good');assert.deepEqual(f.sessions.get('s').nativeRef,f.ref);assert(fs.readFileSync(f.ref.sessionFile,'utf8').startsWith(history));
  f.setError('');const next=await f.tools.accept('p','s',{content:'New user intent'},'new-request',f.lease);assert.equal((await f.settled(next.operationId)).state,'idle');assert.equal(f.streamCalls,2);
  unsubscribe();
 }finally{await f.close();}
});
test('message and restore APIs classify definite preflight model failure without inventing pending requests',async()=>{
 const f=await fixture();
 try{
  const bytes=fs.readFileSync(f.ref.sessionFile);f.setAvailable(false);
  const accepted=f.tools.accept('p','s',{content:'Config removed'},'preflight',f.lease),record=await f.settled(accepted.operationId);
  assert.equal(f.streamCalls,0);assert.deepEqual(fs.readFileSync(f.ref.sessionFile),bytes);assert.equal((await f.tools.models('p','s',f.lease)).canSwitch,true);
  f.setAvailable(true);await assert.rejects(f.tools.restore('p','s','unneeded-restore'),e=>e.code==='SESSION_NOT_UNAVAILABLE');
  assert.equal((await f.tools.models('p','s',f.lease)).canSwitch,true);
  f.setError('');const next=f.tools.accept('p','s',{content:'New intent'},'after-preflight',f.lease);assert.equal((await f.settled(next.operationId)).state,'idle');
  const saved=fs.readFileSync(f.ref.sessionFile);f.setAvailable(false);f.sessions.updateRuntime('s',{state:'unavailable'});
  await assert.rejects(f.tools.restore('p','s','model-unavailable-restore'),e=>e.code==='MODEL_UNAVAILABLE');
  assert.deepEqual(fs.readFileSync(f.ref.sessionFile),saved);
  const stale = await f.tools.open('p', 's', 'before-recovery');
  assert.equal(stale.status, 'unavailable');
  f.setAvailable(true);
  assert.equal((await f.tools.models('p','s',f.lease)).canSwitch,true);
  await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good'},'recover-model',f.lease);
  assert.deepEqual(f.sessions.get('s').nativeRef,f.ref);
  const frames = [];
  const unsubscribe = f.execution.events.subscribe('s', stale.leaseId, frame => frames.push(frame), () => {});
  try {
    assert.equal(frames[0].data.activity.status, 'ready');
    assert.equal(frames[0].data.activity.compacting, false);
    const handle = f.runtime.getHandle('s');
    const previousStream = handle.session.agent.streamFunction;
    handle.session.agent.streamFunction = model => {
      const stream = f.ai.createAssistantMessageEventStream();
      stream.push({ type: 'error', reason: 'error', error: { role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error', errorMessage: 'Controlled rejection after model recovery', timestamp: Date.now() } });
      stream.end();
      return stream;
    };
    const resumed = await f.tools.accept('p','s',{content:'Verify recovered subscription'},'after-recovery',f.lease);
    await f.settled(resumed.operationId);
    handle.session.agent.streamFunction = previousStream;
    for (const type of ['agent_start', 'message_start', 'message_end', 'entry_link', 'agent_settled']) assert.ok(frames.some(frame => frame.data.type === type), type);
  } finally { unsubscribe(); }
 }finally{await f.close();}
});
test('unconfirmed project failure does not create a recovery gate for model changes',async()=>{
 const f=await fixture();try{
  f.runtime.send=async()=>{throw new DomainError('RUNTIME_ERROR','Unconfirmed connection failure',503,true);};
  const accepted=f.tools.accept('p','s',{content:'Failed'},'failed',f.lease);await f.settled(accepted.operationId);
  assert.equal((await f.tools.models('p','s',f.lease)).canSwitch,true);
  await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good'},'change-after-failure',f.lease);
  assert.equal((await f.tools.models('p','s',f.lease)).current.modelId,'good');assert.equal(f.streamCalls,0);
  assert(!fs.existsSync(path.join(f.root,'project-session-operations')));
 }finally{await f.close();}
});
test('message API rejects an unavailable saved model without using the valid application default',async()=>{
 const f=await fixture();
 try{
  await f.tools.switchModel('p','s',{provider:'controlled',modelId:'good'},'select-good',f.lease);
  const before=fs.readFileSync(f.ref.sessionFile),handle=f.runtime.getHandle('s');f.blockModel('good');
  const accepted=f.tools.accept('p','s',{content:'Do not fall back'},'blocked-current',f.lease),record=await f.settled(accepted.operationId);
  assert.equal(f.streamCalls,0);
  assert.equal(handle.session.model.id,'good');assert.deepEqual(fs.readFileSync(f.ref.sessionFile),before);
  const view=await f.tools.models('p','s',f.lease);assert.equal(view.current.modelId,'good');assert.equal(view.current.available,false);assert.equal(view.canSwitch,true);assert(view.models.some(model=>model.modelId==='bad'&&model.available));
  const changed=await f.tools.switchModel('p','s',{provider:'controlled',modelId:'bad'},'explicit-recovery',f.lease);assert.equal(changed.current.modelId,'bad');assert.equal(changed.canSwitch,true);
  f.setError('');const next=f.tools.accept('p','s',{content:'Explicit new intent'},'after-explicit',f.lease);assert.equal((await f.settled(next.operationId)).state,'idle');assert.equal(f.streamCalls,1);
 }finally{await f.close();}
});
test('project message acceptance validates tool configuration before acceptance and keeps an idempotent receipt', async () => {
 const f = await fixture();
 try {
  f.setError('');
  const before = fs.readFileSync(f.ref.sessionFile, 'utf8');
  const request = { content: 'Use selected tools', toolOptions: { enabledTools: ['bash'], decisionEnabled: true } };
  await assert.rejects(f.tools.accept('p', 's', request, 'invalid-selection', f.lease), { code: 'TOOL_CONFIGURATION_CONFLICT' });
  assert.equal(f.streamCalls, 0);
  assert.equal(fs.readFileSync(f.ref.sessionFile, 'utf8'), before);
  const selected = { ...request, toolOptions: { enabledTools: ['write', 'read', 'write'], decisionEnabled: true } };
  const receipt = await f.tools.accept('p', 's', selected, 'tool-selection', f.lease);
  assert.equal((await f.settled(receipt.operationId)).state, 'idle');
  assert.deepEqual(await f.tools.accept('p', 's', { ...selected, toolOptions: { enabledTools: ['read', 'write'], decisionEnabled: true } }, 'tool-selection', f.lease), receipt);
  assert.throws(() => f.tools.accept('p', 's', { ...selected, toolOptions: { enabledTools: [], decisionEnabled: true } }, 'tool-selection', f.lease), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(f.streamCalls, 1);
 } finally { await f.close(); }
});


test('project and workspace message APIs preserve image references and results across Pi sessions', { timeout: 10000 }, async () => {
  const http = require('node:http');
  const sharp = require('sharp');
  const { createHash } = require('node:crypto');
  const png = await sharp({ create: { width: 300, height: 200, channels: 3, background: 'white' } }).png().toBuffer();
  const truncated = png.subarray(0, 80);
  assert.equal((await sharp(truncated).metadata()).width, 300);
  let arrive, release;
  const requested = new Promise(resolve => { arrive = resolve; });
  const paused = new Promise(resolve => { release = resolve; });
  const received = [];
  let releaseWorkspace, workspaceArrived;
  const workspacePaused = new Promise(resolve => { releaseWorkspace = resolve; });
  const workspaceRequested = new Promise(resolve => { workspaceArrived = resolve; });
  let workspaceRequests = 0;
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    received.push({ url: request.url, body });
    arrive();
    await paused;
    if (body.includes('workspace-image-')) {
      if (++workspaceRequests === 2) workspaceArrived();
      await workspacePaused;
    }
    if (body.includes('Unconfirmed image')) { request.socket.destroy(); return; }
    response.setHeader('content-type', 'application/json');
    const data = { b64_json: png.toString('base64') };
    const partial = body.includes('Partial images');
    response.end(JSON.stringify({ data: request.url.endsWith('edits') ? [data] : partial ? [{ b64_json: truncated.toString('base64') }, data] : [data, data] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let f, workspaceFixture, workspaceHandle;
  try {
    f = await fixture(`http://127.0.0.1:${server.address().port}/v1`);
    const handle = f.runtime.getHandle('s');
    let call = { type: 'toolCall', id: 'generate-1', name: 'generate_image', arguments: { prompt: 'Two illustrations', n: 2, size: '1536x1024' } };
    let followup = null;
    handle.session.agent.streamFunction = model => {
      const stream = f.ai.createAssistantMessageEventStream();
      const tool = call;
      if (tool) assert.ok(handle.session.getActiveToolNames().includes(tool.name));
      call = followup;
      followup = null;
      const stopReason = tool ? 'toolUse' : 'stop';
      const message = { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
        timestamp: Date.now(), stopReason, content: tool ? [tool] : [{ type: 'text', text: 'Done' }],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      stream.push({ type: 'done', reason: stopReason, message });
      stream.end();
      return stream;
    };
    const frames = [];
    f.execution.events.subscribe('s', f.lease, frame => frames.push(frame), () => {});
    const accepted = await f.tools.accept('p', 's', { content: 'Generate two images' }, 'generate', f.lease);
    await Promise.race([requested, new Promise((_, reject) => setTimeout(() => reject(Error('Provider did not receive image generation')), 3000).unref())]);
    assert.deepEqual(JSON.parse(received[0].body), { model: 'picture', prompt: 'Two illustrations', n: 2, size: '1536x1024' });
    const started = frames.findIndex(frame => frame.data.type === 'tool_execution_start' && frame.data.payload.toolCallId === 'generate-1');
    const waiting = frames.findIndex(frame => frame.data.type === 'tool_execution_update' && frame.data.payload.partialResult.details.stage === 'waiting');
    assert.ok(started >= 0 && waiting > started);
    assert.equal(frames[started].data.payload.args.size, '1536x1024');
    assert.equal(frames[started].data.payload.args.n, 2);
    const other = await f.tools.open('p', 's', 'open-other-tab');
    const restoredFrames = [];
    const unsubscribe = f.execution.events.subscribe('s', other.leaseId, frame => restoredFrames.push(frame), () => {});
    const active = restoredFrames[0].data.activity.image.active;
    assert.equal(active[0].toolCallId, 'generate-1');
    assert.equal(active[0].details.count, 2);
    assert.equal(restoredFrames[0].data.activity.compacting, false);
    await assert.rejects(f.tools.steer('p', 's', { content: 'Wait' }, 'other-steer', other.leaseId), { code: 'SESSION_BUSY' });
    unsubscribe();
    assert.ok(frames.some(frame => frame.data.type === 'tool_execution_update' && frame.data.payload.partialResult.details.stage === 'waiting'));
    await assert.rejects(f.tools.steer('p', 's', { content: 'Wait' }, 'steer', f.lease), { code: 'SESSION_BUSY' });
    await assert.rejects(f.tools.delete('p', 's'), { code: 'SESSION_BUSY' });
    release();
    await f.settled(accepted.operationId);
    const results = () => handle.manager.getEntries().filter(entry => entry.type === 'message' && entry.message.role === 'toolResult').map(entry => entry.message.details);
    const first = results()[0];
    assert.equal(first.stage, 'done');
    assert.equal(first.images.length, 2);
    const scope = createHash('sha256').update(f.ref.sessionId).digest('hex');
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'attachments', scope, first.images[0].ref)), png);
    assert.equal(f.runtime.imageActivity(handle), null);
    call = { type: 'toolCall', id: 'edit-1', name: 'edit_image', arguments: { prompt: 'Edit the first', imageRefs: [first.images[0].ref], maskRef: first.images[0].ref } };
    const edited = await f.tools.accept('p', 's', { content: 'Edit the first image', references: [{ imageRef: first.images[0].ref }] }, 'edit', f.lease);
    await f.settled(edited.operationId);
    assert.equal(received[1].url, '/v1/images/edits');
    assert.match(received[1].body, /name="image\[\]"/);
    assert.doesNotMatch(received[1].body, /name="mask"/);
    assert.ok(handle.manager.getEntries().some(entry => entry.type === 'custom_message' && entry.content.some(block => block.type === 'text' && block.text.startsWith('会话原图 ') && block.text.includes(first.images[0].ref))));
    assert.notEqual(results()[1].images[0].ref, first.images[0].ref);
    assert.match(fs.readFileSync(f.ref.sessionFile, 'utf8'), new RegExp(first.images[0].ref));
    await assert.rejects(f.tools.accept('p', 's', { content: 'Edit missing image', references: [{ imageRef: `${'0'.repeat(64)}/original.png` }] }, 'missing', f.lease), { code: 'REFERENCE_UNAVAILABLE' });
    assert.equal(f.sessions.get('s').state, 'idle');
    assert.equal(received.length, 2);

    call = { type: 'toolCall', id: 'partial-1', name: 'generate_image', arguments: { prompt: 'Partial images', n: 2 } };
    const partial = await f.tools.accept('p', 's', { content: 'Generate another two' }, 'partial', f.lease);
    await f.settled(partial.operationId);
    assert.equal(results()[2].stage, 'failed');
    assert.equal(results()[2].failures[0].index, 0);
    assert.match(results()[2].failures[0].error, /无法完整解码/);
    assert.equal(results()[2].images[0].index, 1);

    const fork = f.runtime.fork.bind(f.runtime);
    f.runtime.fork = (input, entryId) => fork(input, entryId, path.join(f.root, 'forks', entryId));
    const resultNode = handle.manager.getEntries().findLast(entry => entry.type === 'message' && entry.message.role === 'toolResult');
    const derived = await f.tools.fork('p', 's', { entryId: resultNode.id }, 'derive-images');
    const derivedScope = createHash('sha256').update(derived.nativeRef.sessionId).digest('hex');
    assert.notEqual(derivedScope, scope);
    for (const image of results().flatMap(result => result.images)) {
      assert.deepEqual(fs.readFileSync(path.join(f.root, 'attachments', derivedScope, image.ref)), png);
    }
    assert.equal((await f.tools.fork('p', 's', { entryId: resultNode.id }, 'derive-images')).id, derived.id);

    call = { type: 'toolCall', id: 'invalid-1', name: 'generate_image', arguments: { prompt: 'Too many', n: 3 } };
    const invalid = await f.tools.accept('p', 's', { content: 'Use unsupported count' }, 'invalid-count', f.lease);
    await f.settled(invalid.operationId);
    assert.equal(received.length, 3);
    assert.equal(handle.manager.getEntries().findLast(entry => entry.type === 'message' && entry.message.role === 'toolResult').message.isError, true);
    call = { type: 'toolCall', id: 'compression-invalid', name: 'generate_image', arguments: { prompt: 'Invalid compression', size: '1536x1024', output_compression: 98 } };
    followup = { type: 'toolCall', id: 'compression-fixed', name: 'generate_image', arguments: { prompt: 'JPEG compression', size: '1536x1024', output_format: 'jpeg', output_compression: 98 } };
    const corrected = await f.tools.accept('p', 's', { content: 'Generate with compression' }, 'compression', f.lease);
    await f.settled(corrected.operationId);
    const [compressionFailure, compressionSuccess] = results().slice(-2);
    assert.equal(compressionFailure.stage, 'failed');
    const compressionToolResult = handle.manager.getEntries().find(entry => entry.type === 'message' && entry.message.toolCallId === 'compression-invalid');
    assert.match(compressionToolResult.message.content[0].text, /请求尚未发出.*本轮修正/);
    assert.equal(compressionFailure.size, '1536x1024');
    assert.match(compressionFailure.error, /JPEG 或 WebP/);
    assert.equal(compressionSuccess.stage, 'done');
    assert.equal(received.some(item => item.body.includes('Invalid compression')), false);
    assert.equal(received.filter(item => item.body.includes('JPEG compression')).length, 1);

    const original = first.images[0].ref;
    call = { type: 'toolCall', id: 'save-image-1', name: 'bash', arguments: { command: `cp -n "$PI_SESSION_IMAGE_DIR/${original}" saved.png` } };
    const copied = await f.tools.accept('p', 's', { content: 'Save the original to saved.png' }, 'save-original', f.lease);
    await f.settled(copied.operationId);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'saved.png')), png);
    call = { type: 'toolCall', id: 'unknown-image', name: 'generate_image', arguments: { prompt: 'Unconfirmed image' } };
    followup = { type: 'toolCall', id: 'automatic-retry', name: 'generate_image', arguments: { prompt: 'Automatic resend' } };
    const unknown = await f.tools.accept('p', 's', { content: 'Create an image despite the interrupted response' }, 'unknown-image', f.lease);
    await f.settled(unknown.operationId);
    const unknownResult = results().at(-2);
    assert.equal(unknownResult.stage, 'unknown');
    assert.match(unknownResult.error, /结果未确认/);
    assert.equal(received.filter(item => item.body.includes('Unconfirmed image')).length, 1);
    assert.equal(f.runtime.imageActivity(handle), null);
    assert.equal(received.some(item => item.body.includes('Automatic resend')), false);
    const blocked = handle.manager.getEntries().findLast(entry => entry.type === 'message' && entry.message.role === 'toolResult').message;
    assert.equal(blocked.toolCallId, 'automatic-retry');
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /用户发起新回合/);

    call = { type: 'toolCall', id: 'manual-retry', name: 'generate_image', arguments: { prompt: 'Explicit resend' } };
    const retry = await f.tools.accept('p', 's', { content: 'Retry in a new turn' }, 'manual-retry', f.lease);
    await f.settled(retry.operationId);
    assert.equal(received.filter(item => item.body.includes('Explicit resend')).length, 1);
    assert.equal(results().at(-1).stage, 'done');

    const editDescription = handle.session.getToolDefinition('edit_image').description;
    assert.match(editDescription, /先从当前对话提取.*逐字复制.*省略 maskRef/);
    const previousRequestCount = received.length;
    call = { type: 'toolCall', id: 'missing-mask', name: 'edit_image', arguments: { prompt: 'Use a missing mask', imageRefs: [original], maskRef: `${'0'.repeat(64)}/original.png` } };
    followup = { type: 'toolCall', id: 'corrected-edit', name: 'edit_image', arguments: { prompt: 'Edit the selected region by description', imageRefs: [original] } };
    const recoveredEdit = await f.tools.accept('p', 's', { content: 'Edit part of the first image' }, 'edit-recover-mask', f.lease);
    await f.settled(recoveredEdit.operationId);
    const maskFailure = handle.manager.getEntries().find(entry => entry.type === 'message' && entry.message.toolCallId === 'missing-mask').message;
    assert.equal(maskFailure.details.stage, 'failed');
    assert.match(maskFailure.content[0].text, /maskRef 无法读取.*省略该字段.*本轮修正/);
    assert.equal(received.length, previousRequestCount + 1);
    assert.match(received.at(-1).body, /Edit the selected region by description/);
    assert.equal(results().at(-1).stage, 'done');

    f.setImageModel('picture-default');
    workspaceFixture = require('./workspace-fixture.cjs').fixture({ runtime: f.runtime });
    const service = workspaceFixture.service;
    const workspace = await service.save(null, { name: 'Images', projects: [{ rootPath: workspaceFixture.a }] }, 'workspace');
    const session = service.createSession(workspace.id, {}, 'workspace-session');
    const opened = await service.open(workspace.id, session.id);
    workspaceHandle = f.runtime.getHandle(session.id);
    const workspaceCalls = ['workspace-image-a', 'workspace-image-b'].map(id => ({ type: 'toolCall', id, name: 'generate_image', arguments: { prompt: id } }));
    let next = workspaceCalls;
    workspaceHandle.session.agent.streamFunction = model => {
      const stream = f.ai.createAssistantMessageEventStream();
      const content = next ?? [{ type: 'text', text: 'Done' }], reason = next ? 'toolUse' : 'stop';
      next = null;
      stream.push({ type: 'done', reason, message: { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
        timestamp: Date.now(), stopReason: reason, content,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } } });
      stream.end();
      return stream;
    };
    const workspaceApi = require('./support/controlled-workspace-api.cjs').createWorkspaceApi(service);
    const sendWorkspace = (key, body) => workspaceApi(new Request('http://localhost', { method: 'POST', headers: {
      'content-type': 'application/json', 'x-session-lease-id': opened.leaseId, 'idempotency-key': key,
    }, body: JSON.stringify(body) }), [workspace.id, 'sessions', session.id, 'messages']);
    assert.equal((await sendWorkspace('other-session-ref', { content: 'Use image from project', references: [{ imageRef: first.images[0].ref }] })).status, 422);
    let finished;
    const finishedRound = new Promise(resolve => { finished = resolve; });
    const unlisten = service.events.subscribe(session.id, opened.leaseId, frame => {
      if (['complete', 'error'].includes(frame.data.type)) finished(frame.data.type);
    }, () => {});
    try {
      assert.equal((await sendWorkspace('workspace-generate', { content: 'Create workspace images' })).status, 202);
      await Promise.race([workspaceRequested, new Promise((_, reject) => setTimeout(() => reject(Error('Parallel workspace image requests did not arrive')), 3000).unref())]);
      const reopened = await service.open(workspace.id, session.id);
      const reconnected = [];
      const disconnect = service.events.subscribe(session.id, reopened.leaseId, frame => reconnected.push(frame), () => {});
      try {
        assert.deepEqual(reconnected[0].data.activity.image.active.map(item => item.toolCallId).sort(), workspaceCalls.map(item => item.id).sort());
        assert.deepEqual(service.sessions(workspace.id)[0].allowedActions, ['read', 'inspect']);
        await assert.rejects(service.interrupt(workspace.id, session.id), { code: 'SESSION_BUSY' });
      } finally { disconnect(); }
      releaseWorkspace();
      assert.equal(await finishedRound, 'complete');
      const tree = await service.messages(workspace.id, session.id);
      const generated = tree.entries.filter(({ entry }) => entry.message?.role === 'toolResult').map(({ entry }) => entry.message.details.images[0]);
      assert.equal(generated.length, 2);
      const workspaceScope = createHash('sha256').update(workspaceHandle.manager.getSessionId()).digest('hex');
      for (const image of generated) assert.deepEqual(fs.readFileSync(path.join(f.root, 'attachments', workspaceScope, image.ref)), png);

      const editTool = workspaceHandle.session.getToolDefinition('edit_image');
      assert.equal(Object.hasOwn(editTool.parameters.properties, 'maskRef'), false);
      const attachmentRoot = path.join(f.root, 'attachments');
      const jpeg = await sharp(png).jpeg().toBuffer();
      const { storeSessionFile } = require('../src/infrastructure/references/session-files.server.ts');
      const { originalPath } = storeSessionFile(workspaceHandle.manager.getSessionId(), 'reference.jpg', jpeg.toString('base64'), attachmentRoot);
      const imageRef = path.relative(path.join(attachmentRoot, workspaceScope), originalPath);
      next = [{ type: 'toolCall', id: 'workspace-edit-jpeg', name: 'edit_image', arguments: { prompt: 'Edit the JPEG', imageRefs: [imageRef] } }];
      const jpegRound = new Promise(resolve => { finished = resolve; });
      assert.equal((await sendWorkspace('workspace-edit-jpeg', { content: 'Edit the JPEG', references: [{ imageRef }] })).status, 202);
      assert.equal(await jpegRound, 'complete');
      const editRequest = received.at(-1);
      assert.equal(editRequest.url, '/v1/images/edits');
      assert.match(editRequest.body, /filename="input-0.jpg"\r\nContent-Type: image\/jpeg/);
      assert.doesNotMatch(editRequest.body, /name="mask"/);
    } finally { unlisten(); }
  } finally {
    release();
    releaseWorkspace();
    if (workspaceHandle) await f.runtime.close(workspaceHandle);
    workspaceFixture?.close();
    if (f) await f.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
