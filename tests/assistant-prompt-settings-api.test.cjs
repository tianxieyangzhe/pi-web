require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),Database=require('better-sqlite3'),Module=require('node:module');
const original=Module._load;let guest=false;
const actor={currentIdentity:()=>null,assertAdminActor(){if(guest){const {DomainError}=require('../src/domain/errors.ts');throw new DomainError('FORBIDDEN','仅管理员',403,true);}},withUserRequest:(_request,work)=>work(),assertVisibleProject(){},assertVisibleWorkspace(){},guestModeEnabled:()=>false};
Module._load=function(name,...args){if(name==='@/application/user-actor'||name==='./user-actor')return actor;return original.call(this,name,...args);};
const {usersTargetSchema,imageTargetSchema}=require('../src/infrastructure/database/schema.server.ts');
const {matchesTargetSchema}=require('../src/infrastructure/database/schema-compatibility.ts');
const {createAgentRepository}=require('../src/infrastructure/database/agent-repository.ts');
const {createWorkspaceRepository}=require('../src/infrastructure/database/workspace-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionAssistantStore}=require('../src/infrastructure/database/session-assistant-repository.ts');
const {createPromptSettingsService}=require('../src/application/prompt-settings-service.ts');
const {createPromptSettingsApi}=require('../src/shared/protocol/prompt-settings-api.server.ts');
const {createCatalogService}=require('../src/application/catalog-service.ts');
const {currentETag}=require('../src/domain/assistant.ts');
Module._load=original;
const node=(text,tag='description')=>({tag,text,children:[]});
function fixture(generate=async()=>[node('generated')]){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(usersTargetSchema);
 db.prepare("INSERT INTO projects VALUES('p','P',NULL,'code','/tmp/p','active','t','t')").run();db.prepare("INSERT INTO projects VALUES('q','Q',NULL,'code','/tmp/q','active','t','t')").run();
 const compatible=matchesTargetSchema(db,imageTargetSchema,true);
 const agents=createAgentRepository(db,()=>{if(!compatible)throw Error('Current database rejected by core schema gate');}),workspaces=createWorkspaceRepository(db),sessions=createSessionRepository(db);
 const w=workspaces.save(null,{name:'Workspace',projects:[{rootPath:'/tmp/a'},{rootPath:'/tmp/b'}]},'w');
 const settings=createPromptSettingsService({agents,generate,preview:async(a,cwd,xml)=>JSON.stringify({mode:a.promptMode,basePrompt:a.basePrompt,cwd,xml})}),api=createPromptSettingsApi(settings),scope={kind:'project',id:'p'};
 const catalog=createCatalogService({projects:createProjectRepository(db),mcps:{},agents,normalizeProjectRoot:x=>x});
 const get=(s=scope,id)=>settings.get(s,id),body=(view,changes)=>({referenceAssistantId:view.referenceAssistantId,referenceToken:view.referenceToken,scopeDefaultToken:view.scopeDefaultToken,changes});
 const call=(method,data,s=scope,segments=[])=>api(new Request('http://localhost/api',{method,headers:{origin:'http://localhost','content-type':'application/json','idempotency-key':'gen'},...(data===undefined?{}:{body:JSON.stringify(data)})}),s,segments);
 return {db,agents,settings,catalog,scope,w,workspaces,sessions,get,body,call,close:()=>db.close()};
}
test('prompt settings API edits explicit assistants and rejects stale or foreign writes',async()=>{
 const f=fixture();try{const a=f.catalog.createAgent({name:'Editable',source:{kind:'project',projectId:'p'},promptMode:'inherit'}),initial=f.get(f.scope,a.id);
 const saved=await f.call('PUT',f.body(initial,{projects:[{projectId:'p',content:[node('P details')]}]}));assert.equal(saved.status,200);const value=(await saved.json()).data;assert.equal(value.assistant.id,a.id);assert.equal(f.agents.list().length,3);
 assert.equal((await f.call('PUT',f.body(initial,{projects:[]}))).status,409);
 assert.equal((await f.call('PUT',f.body(value,{projects:[{projectId:'q',content:[node('foreign')]}]}))).status,400);
 assert.equal((await f.call('PUT',f.body(value,{projects:[{projectId:'p',content:[node('one'),node('duplicate')]}]}))).status,400);
 const cleared=await f.call('PUT',f.body(value,{projects:[{projectId:'p',content:[]}]}));assert.equal(cleared.status,200);assert.deepEqual((await cleared.json()).data.projectContents,[]);
 }finally{f.close();}
});
test('assistant CRUD enforces scope ownership, reserved names, builtins, current tokens and empty prompt rules',()=>{
 const f=fixture();try{for(const name of ['默认','素白'])assert.throws(()=>f.catalog.createAgent({basePrompt:"User prompt",name,source:{kind:'project',projectId:'p'}}),{code:'INVALID_INPUT'});
 const a=f.catalog.createAgent({basePrompt:"User prompt",name:'Helper',source:{kind:'project',projectId:'p'}});assert.equal(a.promptMode,'replace');assert.throws(()=>f.catalog.createAgent({basePrompt:"User prompt",name:' Helper ',source:{kind:'project',projectId:'p'}}),{code:'WRITE_CONFLICT',status:409});const other=f.catalog.createAgent({basePrompt:"User prompt",name:'Other',source:{kind:'project',projectId:'p'}});assert.throws(()=>f.catalog.updateAgent(other.id,{name:'Helper',writeETag:currentETag(other)}),{code:'WRITE_CONFLICT',status:409});assert.equal(f.agents.get(other.id).name,'Other');assert.equal(f.catalog.createAgent({basePrompt:"User prompt",name:'Helper',source:{kind:'project',projectId:'q'}}).name,'Helper');assert.throws(()=>f.catalog.updateAgent(a.id,{source:{kind:'project',projectId:'q'},writeETag:currentETag(a)}));
 assert.throws(()=>f.catalog.updateAgent(a.id,{promptMode:'empty',writeETag:currentETag(a)}));assert.throws(()=>f.catalog.updateAgent('agent_default',{name:'changed',writeETag:'bad'}),{code:'PRESET_READ_ONLY'});
 const next=f.catalog.updateAgent(a.id,{promptMode:'replace',basePrompt:'Custom base',writeETag:currentETag(a)});assert.equal(next.basePrompt,'Custom base');assert.throws(()=>f.catalog.updateAgent(a.id,{name:'stale',writeETag:currentETag(a)}),{code:'WRITE_CONFLICT'});
 const ws=f.catalog.createAgent({basePrompt:"User prompt",name:'a',source:{kind:'workspace',workspaceId:f.w.id,projectIds:[f.w.projects[0].id]}});assert.equal(ws.scope,'workspace');
 }finally{f.close();}
});
test('ordinary assistant names may match resource names without acquiring scope-default identity',()=>{
 const f=fixture();try{const source={kind:'project',projectId:'p'},same=f.catalog.createAgent({name:'P',source,promptMode:'inherit'});assert.equal(same.name,'P');assert.equal(same.isScopeDefault,false);assert.equal(f.get(f.scope,same.id).scopeDefaultToken,null);const renamed=f.catalog.updateAgent(same.id,{name:'Ordinary',writeETag:currentETag(same)});assert.equal(f.catalog.updateAgent(same.id,{name:'P',writeETag:currentETag(renamed)}).name,'P');assert.throws(()=>f.catalog.createAgent({name:'P',source,promptMode:'inherit'}),{code:'WRITE_CONFLICT'});const ws=f.catalog.createAgent({name:f.w.name,source:{kind:'workspace',workspaceId:f.w.id,projectIds:null},promptMode:'inherit'});assert.equal(ws.name,f.w.name);assert.equal(f.get({kind:'workspace',id:f.w.id},ws.id).scopeDefaultToken,null);}finally{f.close();}
});
test('assistant creation supports scoped inheritance and exact complete replacement without generating content',()=>{
 const f=fixture();try{
  const body={name:'Custom',source:{kind:'project',projectId:'p'}},before=f.agents.list().length;
  for(const invalid of [{},{basePrompt:''},{basePrompt:'   '},{basePrompt:'a\u0000b'},{basePrompt:'valid',promptMode:'inherit'},{basePrompt:'valid',promptMode:'empty'},{basePrompt:'valid',workspaceContent:[]}])assert.throws(()=>f.catalog.createAgent({...body,...invalid}),{code:'INVALID_INPUT',status:400});
  assert.throws(()=>f.catalog.createAgent({...body,basePrompt:'文'.repeat(90000)}),{code:'PROMPT_CONTENT_TOO_LARGE',status:413});assert.equal(f.agents.list().length,before);
  const text='  完整用户正文\n<project>用户自己的标签</project>\n  ',a=f.catalog.createAgent({...body,basePrompt:text});assert.equal(a.basePrompt,text);assert.equal(a.promptMode,'replace');assert.deepEqual(a.workspaceContent,[]);assert.deepEqual(a.projectContents,[]);
  const inherited=f.catalog.createAgent({name:'Inherited',source:{kind:'project',projectId:'p'},promptMode:'inherit'});assert.equal(inherited.promptMode,'inherit');assert.equal(inherited.basePrompt,'');
  const subset=f.catalog.createAgent({name:'Scoped inherited',source:{kind:'workspace',workspaceId:f.w.id,projectIds:[f.w.projects[1].id]},promptMode:'inherit',basePrompt:''});assert.deepEqual(subset.source.projectIds,[f.w.projects[1].id]);assert.equal(subset.promptMode,'inherit');
  for(const projectIds of [[],['p'],[f.w.projects[0].id,f.w.projects[0].id]])assert.throws(()=>f.catalog.createAgent({name:'Invalid subset',source:{kind:'workspace',workspaceId:f.w.id,projectIds},promptMode:'inherit'}));
  assert.throws(()=>f.catalog.createAgent({name:'General inherit',source:null,promptMode:'inherit'}),{code:'INVALID_INPUT'});
  const edited=f.catalog.updateAgent(a.id,{basePrompt:'Updated user prompt',writeETag:currentETag(a)});assert.equal(edited.basePrompt,'Updated user prompt');assert.equal(edited.promptMode,'replace');
  guest=true;assert.throws(()=>f.catalog.createAgent({...body,name:'Guest',basePrompt:'text'}),{code:'FORBIDDEN',status:403});guest=false;
 }finally{guest=false;f.close();}
});
test('general assistants have no owner and work across project and workspace sessions without becoming settings references',()=>{
 const f=fixture();try{
  const a=f.catalog.createAgent({name:'General',basePrompt:'Use only this user prompt'});assert.equal(a.scope,'general');assert.equal(a.source,null);
  const b=f.catalog.createAgent({name:'Another',basePrompt:'Other',source:null});assert.equal(b.scope,'general');
  assert.throws(()=>f.catalog.createAgent({name:'General',basePrompt:'duplicate',source:null}),{code:'WRITE_CONFLICT'});
  assert.throws(()=>f.catalog.updateAgent(a.id,{promptMode:'inherit',writeETag:currentETag(a)}),{code:'INVALID_INPUT'});
  assert.throws(()=>f.catalog.updateAgent(a.id,{projectIds:['p'],writeETag:currentETag(a)}),{code:'INVALID_INPUT'});
  assert.throws(()=>f.catalog.createAgent({name:'默认',basePrompt:'x'}),{code:'INVALID_INPUT'});
  assert(f.catalog.listReferenceAgents({projectId:'p'}).some(x=>x.id===a.id));assert(f.catalog.listReferenceAgents({projectId:'q'}).some(x=>x.id===a.id));assert(f.catalog.listReferenceAgents({workspaceId:f.w.id}).some(x=>x.id===a.id));
  assert(!f.get().candidates.some(x=>x.id===a.id));assert(!f.get({kind:'workspace',id:f.w.id}).candidates.some(x=>x.id===a.id));assert.throws(()=>f.get(f.scope,a.id),{code:'NOT_FOUND'});
  const p=f.sessions.create({projectId:'p',purpose:'P',agentId:a.id,mcpIds:[],mcpSnapshots:[],nativeRef:null}),q=f.sessions.create({projectId:'q',purpose:'Q',agentId:a.id,mcpIds:[],mcpSnapshots:[],nativeRef:null}),w=f.workspaces.createSession(f.w.id,f.w.projects[1].id,'W','general',a.id),store=createSessionAssistantStore(f.db);
  const identities=[{scope:'project',ownerId:'p',sessionId:p.id},{scope:'project',ownerId:'q',sessionId:q.id},{scope:'workspace',ownerId:f.w.id,sessionId:w.id}];for(const id of identities)assert.equal(store.read(id).assistantId,a.id);
  const updated=f.catalog.updateAgent(a.id,{basePrompt:'Updated general',writeETag:currentETag(a)});assert.equal(updated.source,null);assert.equal(updated.basePrompt,'Updated general');
  f.catalog.updateAgent(a.id,{status:'disabled',writeETag:currentETag(updated)});assert(!f.catalog.listReferenceAgents({projectId:'p'}).some(x=>x.id===a.id));
  f.catalog.deleteAgent(a.id,currentETag(f.agents.get(a.id)));for(const id of identities)assert.equal(store.read(id).assistantId,'agent_default');assert.equal(f.workspaces.session(f.w.id,w.id).defaultProjectId,w.defaultProjectId);
 }finally{f.close();}
});
test('resource rename updates its dedicated current assistant atomically and rejects collisions',()=>{
 const f=fixture();try{const a=f.agents.create({name:'P',description:null,scope:'project',source:{kind:'project',projectId:'p'},status:'active',promptMode:'inherit',basePrompt:'',workspaceContent:[],projectContents:[],isScopeDefault:true});const v=f.get(f.scope,a.id);const saved=f.settings.save(f.scope,f.body(v,{projects:[{projectId:'p',content:[node('Keep content')]}]}));const id=saved.referenceAssistantId;
 const renamed=f.catalog.updateProject('p',{name:'Renamed'},currentETag(f.catalog.getProject('p')));assert.equal(renamed.name,'Renamed');assert.equal(f.agents.get(id).name,'Renamed');assert.equal(f.agents.get(id).projectContents[0].content[0].text,'Keep content');
 f.catalog.createAgent({basePrompt:"User prompt",name:'Collision',source:{kind:'project',projectId:'p'}});assert.throws(()=>f.catalog.updateProject('p',{name:'Collision'},currentETag(f.catalog.getProject('p'))),{code:'WRITE_CONFLICT'});assert.equal(f.catalog.getProject('p').name,'Renamed');assert.equal(f.agents.get(id).name,'Renamed');
 for(const field of ['revision','contentSha256'])assert.throws(()=>f.catalog.updateAgent(id,{[field]:1,writeETag:currentETag(f.agents.get(id))}),{code:'INVALID_INPUT'});
 }finally{f.close();}
});
test('settings preview uses draft and first member without writes; selected subset rejects excluded primary',async()=>{
 const f=fixture();try{const scope={kind:'workspace',id:f.w.id},view=f.get(scope,f.catalog.createAgent({name:'Preview helper',source:{kind:'workspace',workspaceId:f.w.id,projectIds:null},promptMode:'inherit'}).id);const response=await f.call('POST',{referenceAssistantId:view.referenceAssistantId,referenceToken:view.referenceToken,scopeDefaultToken:view.scopeDefaultToken,draftChanges:{workspaceContent:[node('Map','architecture')]}},scope,['preview']);assert.equal(response.status,200);const preview=(await response.json()).data;assert.equal(preview.cwdProjectId,f.w.projects[0].id);assert.equal(preview.isDraft,true);assert(preview.systemPrompt.includes('Map'));assert.equal(f.agents.list().length,3);
 const a=f.catalog.createAgent({basePrompt:"User prompt",name:'subset',source:{kind:'workspace',workspaceId:f.w.id,projectIds:[f.w.projects[1].id]}}),v=f.get(scope,a.id);const automatic=await f.call('POST',{referenceAssistantId:a.id,referenceToken:v.referenceToken},scope,['preview']);assert.equal(automatic.status,200);assert.equal((await automatic.json()).data.cwdProjectId,f.w.projects[1].id);const invalid=await f.call('POST',{referenceAssistantId:a.id,referenceToken:v.referenceToken,primaryProjectId:f.w.projects[0].id},scope,['preview']);assert.equal(invalid.status,409);assert.equal((await invalid.json()).error.code,'PRIMARY_PROJECT_OUTSIDE_SCOPE');
 }finally{f.close();}
});
test('default assistant is read-only and workspace preview reflects current members without writes or generation',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return [node('unexpected')];});try{
 const s={kind:'workspace',id:f.w.id},v=f.get(s),snapshot=JSON.stringify(f.agents.list());assert.equal(v.referenceAssistantId,'agent_default');assert.equal(v.assistant.readOnly,true);
 const input={referenceAssistantId:v.referenceAssistantId,referenceToken:v.referenceToken};
 for(const changes of [{},{workspaceContent:[node('forbidden','architecture')]}]){const denied=await f.call('PUT',f.body(v,changes),s);assert.equal(denied.status,403);assert.equal((await denied.json()).error.code,'PRESET_READ_ONLY');}
 const draft=await f.call('POST',{...input,draftChanges:{}},s,['preview']);assert.equal(draft.status,403);
 const gen=await f.call('POST',{...input,target:{kind:'architecture'},requirements:'Generate'},s,['generations']);assert.equal(gen.status,403);assert.equal(calls,0);
 const response=await f.call('POST',input,s,['preview']);assert.equal(response.status,200);const p=JSON.parse((await response.json()).data.systemPrompt);assert(p.xml.includes('Workspace'));for(const project of f.w.projects)assert(p.xml.includes(project.rootPath));assert.equal(p.mode,'inherit');assert.equal(JSON.stringify(f.agents.list()),snapshot);
 f.workspaces.save(f.w.id,{name:'Renamed workspace',projects:[{id:f.w.projects[1].id,rootPath:f.w.projects[1].rootPath}]},f.w.writeETag);const next=f.get(s);const updated=await f.call('POST',{referenceAssistantId:next.referenceAssistantId,referenceToken:next.referenceToken},s,['preview']);assert.equal(updated.status,200);const xml=JSON.parse((await updated.json()).data.systemPrompt).xml;assert(xml.includes('Renamed workspace'));assert(!xml.includes(f.w.projects[0].rootPath));assert(xml.includes(f.w.projects[1].rootPath));assert.equal(JSON.stringify(f.agents.list()),snapshot);
 const helper=f.catalog.createAgent({name:'Explicit helper',source:{kind:'workspace',workspaceId:f.w.id,projectIds:null},promptMode:'inherit'});assert.equal(f.get(s).referenceAssistantId,'agent_default');assert.equal(f.get(s,helper.id).assistant.readOnly,false);
 }finally{f.close();}
});
test('generation retries retain their task after reference edit, disable and delete without rerunning',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return [node('draft')];});try{
  const a=f.catalog.createAgent({basePrompt:"User prompt",name:'Helper',source:{kind:'project',projectId:'p'}}),v=f.get(f.scope,a.id),body={referenceAssistantId:a.id,referenceToken:v.referenceToken,target:{kind:'project',projectId:'p'},requirements:'Describe'};
  const first=await f.call('POST',body,f.scope,['generations']);assert.equal(first.status,202);const job=(await first.json()).data;await new Promise(setImmediate);
  for(const patch of [{description:'changed'},{status:'disabled'}]){f.catalog.updateAgent(a.id,{...patch,writeETag:currentETag(f.agents.get(a.id))});const retry=await f.call('POST',body,f.scope,['generations']);assert.equal(retry.status,202);const task=(await retry.json()).data;assert.equal(task.id,job.id);assert.equal(task.needsReload,true);}
  f.catalog.deleteAgent(a.id,currentETag(f.agents.get(a.id)));const retry=await f.call('POST',body,f.scope,['generations']);assert.equal(retry.status,202);assert.equal((await retry.json()).data.id,job.id);assert.equal(calls,1);
  const conflict=await f.call('POST',{...body,requirements:'different'},f.scope,['generations']);assert.equal(conflict.status,409);assert.equal((await conflict.json()).error.code,'IDEMPOTENCY_CONFLICT');
  guest=true;assert.equal((await f.call('POST',body,f.scope,['generations'])).status,403);guest=false;
 }finally{guest=false;f.close();}
});
test('delete and session selection reset are atomic and keep native identity intact',()=>{
 const f=fixture();try{const a=f.catalog.createAgent({basePrompt:"User prompt",name:'Helper',source:{kind:'project',projectId:'p'}});const s=f.sessions.create({projectId:'p',purpose:'keep',agentId:a.id,mcpIds:[],mcpSnapshots:[],nativeRef:{kind:'pi',cwd:'/tmp/p',sessionFile:'/tmp/native.jsonl',sessionId:'native'}});const store=createSessionAssistantStore(f.db),identity={scope:'project',ownerId:'p',sessionId:s.id};assert.equal(store.read(identity).assistantId,a.id);
 f.db.exec("CREATE TRIGGER fail_agent_delete BEFORE DELETE ON agents WHEN OLD.id!='agent_default' BEGIN SELECT RAISE(ABORT,'controlled failure'); END;");assert.throws(()=>f.agents.delete(a.id,currentETag(a)),/controlled failure/);assert.equal(store.read(identity).assistantId,a.id);assert(f.agents.get(a.id));f.db.exec('DROP TRIGGER fail_agent_delete');
 f.agents.delete(a.id,currentETag(a));assert.equal(store.read(identity).assistantId,'agent_default');assert.deepEqual(f.sessions.get(s.id).nativeRef,s.nativeRef);assert.equal(f.sessions.get(s.id).purpose,'keep');
 const q=f.catalog.createAgent({basePrompt:"User prompt",name:'Q helper',source:{kind:'project',projectId:'q'}});assert.throws(()=>store.write(identity,q.id,store.read(identity).writeETag),{code:'SCOPE_MISMATCH'});
 }finally{f.close();}
});
test('workspace scope changes cannot exclude a selected primary project',()=>{
 const f=fixture();try{const a=f.catalog.createAgent({basePrompt:"User prompt",name:'helper',source:{kind:'workspace',workspaceId:f.w.id,projectIds:null}});const session=f.workspaces.createSession(f.w.id,f.w.projects[1].id,'Keep','s',a.id);assert.throws(()=>f.catalog.updateAgent(a.id,{projectIds:[f.w.projects[0].id],writeETag:currentETag(a)}),{code:'ASSISTANT_IN_USE'});assert.equal(f.workspaces.session(f.w.id,session.id).defaultProjectId,f.w.projects[1].id);
 }finally{f.close();}
});
test('generation API deduplicates, returns draft without saving and cancellation settles safely',async()=>{
 let finish;const f=fixture((_input,signal)=>new Promise((resolve,reject)=>{finish=resolve;signal.addEventListener('abort',()=>reject(Error('cancel')));}));try{const helper=f.catalog.createAgent({name:'Generator',source:{kind:'project',projectId:'p'},promptMode:'inherit'}),v=f.get(f.scope,helper.id),request={referenceAssistantId:v.referenceAssistantId,referenceToken:v.referenceToken,target:{kind:'project',projectId:'p'},requirements:'Describe P'};const first=await f.call('POST',request,f.scope,['generations']);assert.equal(first.status,202);const job=(await first.json()).data;
 assert.equal((await (await f.call('POST',request,f.scope,['generations'])).json()).data.id,job.id);assert.equal((await f.call('POST',{...request,requirements:'changed'},f.scope,['generations'])).status,409);
 await new Promise(setImmediate);finish([node('draft')]);await new Promise(setImmediate);const done=f.settings.generation(f.scope,job.id);assert.equal(done.status,'succeeded');assert.equal(f.agents.list().length,3);assert.equal(f.settings.cancel(f.scope,job.id).status,'succeeded');
 const again=f.settings.start(f.scope,request,'new');await new Promise(setImmediate);f.settings.cancel(f.scope,again.id);await new Promise(setImmediate);assert.equal(f.settings.generation(f.scope,again.id).status,'cancelled');
 }finally{f.close();}
});
test('content update API forwards guidance and complete existing draft, keeps results unsaved and preserves configuration on failure',async()=>{
 let captured,fail=false;const f=fixture(async input=>{captured=input;if(fail)throw Error('controlled failure');return [node('## Current structure\nVerified result')];});try{
  const helper=f.catalog.createAgent({name:'Content helper',source:{kind:'workspace',workspaceId:f.w.id,projectIds:[f.w.projects[1].id]},promptMode:'inherit'}),scope={kind:'workspace',id:f.w.id},v=f.get(scope,helper.id),draft=[node('Existing architecture','responsibilities'),node('Keep business constraints','constraints')];
  const body={referenceAssistantId:helper.id,referenceToken:v.referenceToken,target:{kind:'project',projectId:f.w.projects[1].id},requirements:'Focus on authentication; the legacy endpoint is retired.',currentDraft:draft};
  const before=JSON.stringify(f.agents.get(helper.id)),response=await f.call('POST',body,scope,['generations']);assert.equal(response.status,202);const job=(await response.json()).data;await new Promise(setImmediate);
  assert.equal(captured.requirements,body.requirements);assert.deepEqual(captured.currentDraft,draft);assert.deepEqual(captured.projects,[{id:f.w.projects[1].id,name:f.w.projects[1].name}]);assert.equal(f.settings.generation(scope,job.id).status,'succeeded');assert.equal(JSON.stringify(f.agents.get(helper.id)),before);
  fail=true;const failed=f.settings.start(scope,body,'fail-update');await new Promise(setImmediate);assert.equal(f.settings.generation(scope,failed.id).status,'failed');assert.equal(JSON.stringify(f.agents.get(helper.id)),before);
 }finally{f.close();}
});
test('content editing API uses the real Pi SDK without project tools or files and leaves the user configuration unchanged',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
 const pi=await import('@earendil-works/pi-coding-agent');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'prompt-generation-api-'))),requests=[];
 fs.writeFileSync(path.join(root,'README.md'),'Controlled project facts');
 const result=[node('User-defined background, reworded only')];
 const sessions=[];
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;requests.push(JSON.parse(body));
  const delta={role:'assistant',content:JSON.stringify(result)};
  res.writeHead(200,{'content-type':'text/event-stream'});
  for(const [change,finish] of [[delta,null],[{},'stop']])res.write('data: '+JSON.stringify({id:'controlled',object:'chat.completion.chunk',created:1,model:'controlled',choices:[{index:0,delta:change,finish_reason:finish}]})+'\n\n');
  res.end('data: [DONE]\n\n');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let f;const loader=Module._load;
 try{
  const runtime=await pi.ModelRuntime.create({credentials:{async read(){},async list(){return [];},async modify(){},async delete(){}},modelsPath:null,allowModelNetwork:false,refreshOnCreate:false});
  runtime.registerProvider('controlled',{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fake',api:'openai-completions',models:[{id:'controlled',name:'controlled',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:128000,maxTokens:1000}]});
  Module._load=function(name,...args){if(name==='@earendil-works/pi-coding-agent')return {...pi,createAgentSession:async options=>{sessions.push(options);return pi.createAgentSession(options);}};if(name==='./model-config.server')return {createConfiguredModelRuntime:async()=>({runtime,model:runtime.getModel('controlled','controlled')})};return loader.call(this,name,...args);};
  const {generatePromptContent}=require('../src/infrastructure/pi/prompt-generation.server.ts');Module._load=loader;
  f=fixture(generatePromptContent);f.db.prepare('UPDATE projects SET root_path=? WHERE id=?').run(root,'p');
  const assistant=f.catalog.createAgent({name:'SDK generator',source:{kind:'project',projectId:'p'},promptMode:'inherit'}),view=f.get(f.scope,assistant.id),before=JSON.stringify(f.agents.get(assistant.id));
  const response=await f.call('POST',{referenceAssistantId:assistant.id,referenceToken:view.referenceToken,target:{kind:'project',projectId:'p'},requirements:'Reword only my supplied background',currentDraft:[node('User-defined background')]},f.scope,['generations']);
  assert.equal(response.status,202);const job=(await response.json()).data;
  const deadline=Date.now()+10000;let done;
  do{await new Promise(resolve=>setTimeout(resolve,10));done=f.settings.generation(f.scope,job.id);}while(['queued','running'].includes(done.status)&&Date.now()<deadline);
  assert.equal(done.status,'succeeded',JSON.stringify(done.error));assert.deepEqual(done.result,result);
  assert.equal(requests.length,1);assert.deepEqual(requests[0].tools??[],[]);
  assert.deepEqual(sessions[0].tools,[]);assert.deepEqual(sessions[0].customTools,[]);assert.equal(sessions[0].cwd,os.tmpdir());
  const payload=JSON.stringify(requests[0]);assert.ok(payload.includes('User-defined background'));assert.ok(payload.includes('Reword only my supplied background'));
  assert.ok(!payload.includes('Controlled project facts'));assert.ok(!payload.includes(root));
  assert.equal(requests[0].messages.some(message=>message.role==='tool'),false);
  assert.equal(JSON.stringify(f.agents.get(assistant.id)),before);
  assert.deepEqual(fs.readdirSync(root),['README.md']);
 }finally{Module._load=loader;f?.close();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});}
});
test('optional workspace content can stay empty, be cleared explicitly and return an empty unsaved editing result',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return [];});try{
  const helper=f.catalog.createAgent({name:'User content',source:{kind:'workspace',workspaceId:f.w.id,projectIds:null},promptMode:'inherit'}),scope={kind:'workspace',id:f.w.id};
  let v=f.get(scope,helper.id);assert.deepEqual(v.workspaceContent,[]);assert.equal(calls,0);
  const preview=await f.call('POST',{referenceAssistantId:helper.id,referenceToken:v.referenceToken},scope,['preview']);assert.equal(preview.status,200);assert.equal(calls,0);
  let response=await f.call('PUT',f.body(v,{workspaceContent:[node('My exact instruction','architecture')]}),scope);assert.equal(response.status,200);
  v=(await response.json()).data;
  response=await f.call('POST',{referenceAssistantId:helper.id,referenceToken:v.referenceToken,target:{kind:'architecture'},requirements:'Clear this content',currentDraft:v.workspaceContent},scope,['generations']);assert.equal(response.status,202);
  const job=(await response.json()).data;await new Promise(setImmediate);const done=f.settings.generation(scope,job.id);assert.equal(done.status,'succeeded');assert.deepEqual(done.result,[]);assert.equal(calls,1);
  assert.deepEqual(f.agents.get(helper.id).workspaceContent,[node('My exact instruction','architecture')]);
  response=await f.call('PUT',f.body(v,{workspaceContent:[]}),scope);assert.equal(response.status,200);assert.deepEqual((await response.json()).data.workspaceContent,[]);assert.equal(calls,1);
 }finally{f.close();}
});
test('settings API reports missing builtin configuration instead of creating replacement records',async()=>{
 const f=fixture();try{f.db.exec("DROP TRIGGER assistant_builtin_delete;DELETE FROM agents WHERE id='agent_plain'");const response=await f.call('GET');assert.equal(response.status,503);assert.equal((await response.json()).error.code,'ASSISTANT_CONFIGURATION_ERROR');assert.equal(f.db.prepare("SELECT count(*) n FROM agents WHERE id='agent_plain'").get().n,0);}finally{f.close();}
});
test('management API rejects visitors and foreign-origin mutations before saving',async()=>{
 const f=fixture();try{guest=true;assert.equal((await f.call('GET')).status,403);guest=false;const view=f.get();const response=await createPromptSettingsApi(f.settings)(new Request('http://localhost/api',{method:'PUT',headers:{origin:'http://evil','content-type':'application/json'},body:JSON.stringify(f.body(view,{}))}),f.scope,[]);assert.equal(response.status,403);assert.equal(f.agents.list().length,2);}finally{guest=false;f.close();}
});
