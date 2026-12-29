require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),Module=require('node:module'),Database=require('better-sqlite3');
const pause=()=>new Promise(resolve=>setTimeout(resolve,5));
test('message and assistant APIs send current SDK sections to a controlled provider, freeze active requests and preserve native identity',async()=>{
 const pi=await import('@earendil-works/pi-coding-agent'),ai=await import('@earendil-works/pi-ai'),original=Module._load;
 const actor={currentIdentity:()=>null,assertAdminActor(){},withUserRequest:(_r,f)=>f(),assertVisibleProject(){},assertVisibleWorkspace(){},guestModeEnabled:()=>false,guestFixedTools:()=>undefined};
 Module._load=function(name,...args){if(name==='@earendil-works/pi-coding-agent')return pi;if(name==='@earendil-works/pi-ai')return ai;if(name==='@/application/user-actor'||name==='./user-actor')return actor;return original.call(this,name,...args);};
 let PiSessionRuntime,createAgentRepository,createSessionRepository,createSessionAssistantStore,createSessionAssistantAccess,createSessionExecutionService,createSessionToolsService,initializeSession,schema,previewAssistantPrompt,currentETag;
 try{({PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts'));({createAgentRepository}=require('../src/infrastructure/database/agent-repository.ts'));({createSessionRepository}=require('../src/infrastructure/database/session-repository.ts'));({createSessionAssistantStore}=require('../src/infrastructure/database/session-assistant-repository.ts'));({createSessionAssistantAccess}=require('../src/application/session-assistant-service.ts'));({createSessionExecutionService}=require('../src/application/session-execution-service.ts'));({createSessionToolsService}=require('../src/application/session-tools-service.ts'));({initializeSession}=require('./support/initialize-pi-session.ts'));schema=require('../src/infrastructure/database/schema.server.ts').usersTargetSchema;({previewAssistantPrompt}=require('../src/infrastructure/pi/assistant-prompt.server.ts'));({currentETag}=require('../src/domain/assistant.ts'));}finally{Module._load=original;}
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'assistant-runtime-api-'))),db=new Database(':memory:');db.exec(schema);db.pragma('foreign_keys=ON');
 const requests=[];let release=null,hold=false;
 const server=http.createServer(async(req,res)=>{let text='';for await(const chunk of req)text+=chunk;requests.push(JSON.parse(text));
  if(requests.length===1){
   res.writeHead(503,{'content-type':'application/json'});
   res.end(JSON.stringify({error:{code:'server_busy',message:'Our servers are currently busy. Please try again in a moment.'}}));
   return;
  }
  const finish=()=>{if(res.writableEnded)return;res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: '+JSON.stringify({id:'controlled',object:'chat.completion.chunk',created:1,model:'controlled',choices:[{index:0,delta:{role:'assistant',content:'ok'},finish_reason:null}]})+'\n\n');res.write('data: '+JSON.stringify({id:'controlled',object:'chat.completion.chunk',created:1,model:'controlled',choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');res.end('data: [DONE]\n\n');};if(hold)release=finish;else finish();});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const modelRuntime=await pi.ModelRuntime.create({credentials:{async read(){},async list(){return [];},async modify(){},async delete(){}},modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
 modelRuntime.registerProvider('controlled',{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fake',api:'openai-completions',models:['controlled','controlled-next'].map(id=>({id,name:id,reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}))});
 db.prepare("INSERT INTO projects VALUES('p','Project',NULL,'code',?,'active','t','t')").run(root);
 const agents=createAgentRepository(db),sessions=createSessionRepository(db),manager=initializeSession('prompt',root,root),ref={kind:'pi',cwd:root,sessionFile:manager.getSessionFile(),sessionId:manager.getSessionId()};
 const record=sessions.create({projectId:'p',purpose:'preserve',agentId:'agent_default',mcpIds:[],mcpSnapshots:[],nativeRef:ref});
 const runtime=new PiSessionRuntime(async()=>({runtime:modelRuntime,sessionNetwork:{retry:{enabled:true,maxRetries:1,baseDelayMs:10,provider:{maxRetries:0}}},defaults:{provider:'controlled',modelId:'controlled'},models:modelRuntime.getModels(),configuration:{models:'controlled',settings:'controlled'}}));
 const selection=createSessionAssistantAccess(createSessionAssistantStore(db),id=>agents.get(id)),projects={get:()=>({id:'p',name:'Project',status:'active',rootPath:root})};
 const execution=createSessionExecutionService({sessions,projects,catalog:{getAgent:id=>agents.get(id)},assistants:selection,runtime}),tools=createSessionToolsService({sessions,projects,runtime,execution,assertWritable(){},present:v=>v,catalog:{getAgent:id=>agents.get(id)}});
 const opened=await tools.open('p',record.id,'open'),lease=opened.leaseId;
 async function waitFor(check){for(let i=0;i<600;i++){if(check())return;await pause();}throw Error('Controlled API did not settle');}
 async function send(key){await tools.accept('p',record.id,{content:key},key,lease);await waitFor(()=>sessions.get(record.id).state==='idle'&&requests.length>0);}
 const prompt=request=>request.messages.filter(m=>m.role==='system'||m.role==='developer').map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n');
 try{
  const retries=[];
  const unsubscribe=execution.events.subscribe(record.id,lease,frame=>{
   if(frame.event==='message'&&frame.data.type.startsWith('auto_retry_'))retries.push(frame.data.payload);
  },()=>{});
  await send('default');
  assert.equal(requests.length,2);
  const defaultPrompt = prompt(requests.at(-1));
  assert.match(defaultPrompt, /回复规范\n- 默认简洁作答[^\n]+\n- 保留关键事实、风险及未完成事项[^\n]+\n\n文件引用/);
  assert.match(defaultPrompt, /Markdown 链接.*真实绝对路径/);
  assert.match(defaultPrompt, /跨项目文件须使用实际所属项目的绝对路径/);
  assert.match(defaultPrompt, /尚未确认存在的文件.*不生成链接/);
  assert.deepEqual(retries.map(event=>event.type),['auto_retry_start','auto_retry_end']);
  assert.equal(retries[0].maxAttempts,1);
  assert.equal(retries[1].success,true);
  const history=(await execution.messages(record.id)).entries.map(item=>item.entry);
  const [failure,edit,success]=history.slice(-3);
  assert.match(failure.message.errorMessage,/servers are currently busy/);
  assert.equal(edit.type,'context_edit');assert.equal(edit.targetId,failure.id);assert.equal(edit.replacement,null);
  assert.equal(success.parentId,edit.id);assert.equal(success.message.stopReason,'stop');
  assert(defaultPrompt.includes('<project name="Project" directory='));assert(defaultPrompt.includes('<rules>'));assert(defaultPrompt.includes('<tools>'));assert(!defaultPrompt.includes('<docs>'));assert(!defaultPrompt.includes('<addendum>'));assert(requests.at(-1).tools.length>0);assert(defaultPrompt.includes('<model>'));assert(defaultPrompt.includes('controlled'));
  await tools.switchModel('p',record.id,{provider:'controlled',modelId:'controlled-next'},'switch-model',lease);await send('model-switched');const switchedPrompt=prompt(requests.at(-1));assert.equal(requests.at(-1).model,'controlled-next');assert.match(switchedPrompt,/<model>[^]*controlled-next[^]*<\/model>/);assert(!switchedPrompt.includes('<docs>'));
  const a=agents.create({name:'Current',description:null,scope:'project',source:{kind:'project',projectId:'p'},promptMode:'inherit',basePrompt:'',workspaceContent:[],projectContents:[{projectId:'p',content:[{tag:'description',text:'Original details',children:[]}]}],status:'active',isScopeDefault:false});
  let selected=execution.assistant(record.id);execution.changeAssistant(record.id,{assistantId:a.id},selected.writeETag,lease);
  const context=require('../src/application/native-context-service.ts').createNativeContextService({sessions,projects,runtime,assertWritable(){throw Error('read only');}});
  assert.match(context.content('p',record.id).systemPrompt,/Original details/);
  hold=true;await tools.accept('p',record.id,{content:'freeze'},'freeze',lease);await waitFor(()=>release!==null);assert(prompt(requests.at(-1)).includes('Original details'));
  agents.update(a.id,{projectContents:[{projectId:'p',content:[{tag:'description',text:'Changed details',children:[]}]}]},currentETag(a));assert(!prompt(requests.at(-1)).includes('Changed details'));release();release=null;hold=false;await waitFor(()=>sessions.get(record.id).state==='idle');
  await send('next');const nextPrompt=prompt(requests.at(-1));assert(nextPrompt.includes('Changed details'));assert.match(nextPrompt, /Markdown 链接.*真实绝对路径/);assert(nextPrompt.includes('<rules>'));assert(!nextPrompt.includes('<docs>'));assert(!nextPrompt.includes('<addendum>'));
  const custom='  USER COMPLETE PROMPT\n<docs>User text stays literal</docs>\n工具由用户说明。  ';const general=agents.create({name:'General',description:null,scope:'general',source:null,promptMode:'replace',basePrompt:custom,workspaceContent:[],projectContents:[],status:'active',isScopeDefault:false});selected=execution.assistant(record.id);execution.changeAssistant(record.id,{assistantId:general.id},selected.writeETag,lease);await send('complete-replacement');assert.equal(prompt(requests.at(-1)),custom);assert(requests.at(-1).tools.length>0);
  const config=require('../src/domain/assistant.ts').currentConfiguration(agents.get(general.id));const xml=require('../src/domain/assistant.ts').applicationPrompt(config,[projects.get('p')],'p');assert.equal(xml,'');const preview=await previewAssistantPrompt(config,root,xml);assert.equal(preview,custom);
  selected=execution.assistant(record.id);execution.changeAssistant(record.id,{assistantId:'agent_plain'},selected.writeETag,lease);assert.equal(context.content('p',record.id).systemPrompt,'');await send('plain');assert.equal(prompt(requests.at(-1)),'');assert(requests.at(-1).tools.length>0);
  unsubscribe();
  assert.deepEqual(sessions.get(record.id).nativeRef,ref);assert.equal(sessions.get(record.id).purpose,'preserve');assert.equal(fs.readdirSync(root).filter(name=>name==='agents'||name==='project-rules').length,0);
 }finally{release?.();await execution.close(record.id);const handle=runtime.getHandle(record.id);if(handle)await runtime.close(handle);await new Promise(resolve=>server.close(resolve));db.close();fs.rmSync(root,{recursive:true,force:true});}
});
