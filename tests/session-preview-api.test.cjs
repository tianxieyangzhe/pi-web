require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');

for(const scope of ['project','workspace'])test(`${scope} session list API reuses unchanged previews and invalidates changed or unavailable native history`,async()=>{
  const pi=await import('@earendil-works/pi-coding-agent');
  const ai=await import('@earendil-works/pi-ai');
  const originalLoad=Module._load;
  let PiSessionRuntime,persistManager;
  Module._load=function(name,...args){
    if(name==='@earendil-works/pi-coding-agent')return pi;
    if(name==='@earendil-works/pi-ai')return ai;
    return originalLoad.call(this,name,...args);
  };
  try{
    ({PiSessionRuntime}=require('../src/infrastructure/pi/pi-session-runtime.server.ts'));
    ({persistManager}=require('../src/infrastructure/pi/session-artifacts.server.ts'));
  }finally{Module._load=originalLoad;}
  const f=require('./workspace-fixture.cjs').fixture();
  const runtime=new PiSessionRuntime(async()=>{throw Error('list must not resolve models');});
  const manager=pi.SessionManager.create(fs.realpathSync(f.a),path.join(f.root,'native'));
  manager.appendMessage({role:'user',content:'first',timestamp:Date.now()});
  persistManager(manager);
  const file=manager.getSessionFile();
  const ref={kind:'pi',cwd:fs.realpathSync(f.a),sessionId:manager.getSessionId(),sessionFile:file};
  let list,record;
  if(scope==='project'){
    const projects=require('../src/infrastructure/database/project-repository.ts').createProjectRepository(f.db);
    const sessions=require('../src/infrastructure/database/session-repository.ts').createSessionRepository(f.db);
    const project=projects.create({name:'P',rootPath:ref.cwd,kind:'code',status:'active',description:null});
    record=sessions.create({projectId:project.id,purpose:'preserved',agentId:null,agentSnapshot:null,mcpIds:[],mcpSnapshots:[]});
    record=sessions.setNativeRefIfAbsent(record.id,ref);
    const service=require('../src/application/project-session-service.ts').createProjectSessionService({projects,sessions,operations:{list:()=>[]},preview:value=>runtime.preview(value)});
    list=()=>service.list(project.id);
  }else{
    const workspace=f.repository.save(null,{name:'W',projects:[{rootPath:ref.cwd}],defaultProjectIndex:0},'w');
    record=f.repository.createSession(workspace.id,undefined,'preserved','s');
    f.repository.bindNative(workspace.id,record.id,ref);
    const service=require('../src/application/workspace-service.ts').createWorkspaceService({repository:f.repository,directories:require('../src/infrastructure/workspaces/directories.server.ts').workspaceDirectories,runtime,preview:value=>runtime.preview(value)});
    list=()=>service.sessions(workspace.id);
  }
  const originalRead=fs.readFileSync;
  let reads=0;
  fs.readFileSync=function(target,...args){
    if(target===file||typeof target==='number'&&fs.fstatSync(target).ino===fs.statSync(file).ino)reads++;
    return originalRead.call(this,target,...args);
  };
  try{
    const first=list()[0];
    assert.equal(first.lastUserInput,'first');
    assert.equal(first.purpose,'preserved');
    const coldReads=reads;
    assert(coldReads>0);
    assert.equal(list()[0].lastUserInput,'first');
    assert.equal(reads,coldReads,'unchanged list refresh must not parse native history again');
    manager.appendMessage({role:'user',content:'new input',timestamp:Date.now()});
    persistManager(manager);
    assert.equal(list()[0].lastUserInput,'new input');
    assert(reads>coldReads);
    const saved=originalRead(file);
    const replaced=path.join(f.root,'replacement.jsonl');
    fs.writeFileSync(replaced,saved.toString().replace('new input','different'));
    fs.renameSync(replaced,file);
    assert.equal(list()[0].lastUserInput,'different','same-size replacement invalidates preview');
    fs.writeFileSync(file,'broken history\n');
    assert.equal(list()[0].previewUnavailable,true);
    fs.writeFileSync(file,saved);
    assert.equal(list()[0].lastUserInput,'new input','recover after corrupted file is repaired');
    fs.unlinkSync(file);
    assert.equal(list()[0].previewUnavailable,true,'missing file never reuses old preview');
    fs.writeFileSync(file,saved);
    assert.equal(runtime.preview({nativeRef:{...ref,sessionId:'wrong'},createdAt:record.createdAt}).previewUnavailable,true);
    assert.equal(list()[0].lastUserInput,'new input');
    assert.equal(originalRead(file).equals(saved),true,'list calls never rewrite native history');
  }finally{fs.readFileSync=originalRead;f.close();}
});
