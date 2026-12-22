require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),fs=require('node:fs'),path=require('node:path');
let actor={user:{id:'admin',name:'admin'}};
const original=Module._load;
Module._load=function(id,...args){
  if(id==='@/bootstrap/users.server')return {getUserAuth:()=>({authenticate:()=>actor})};
  if(id==='@/infrastructure/auth/user-settings.server')return {getUserSettings:()=>({guestMode:true})};
  return original.call(this,id,...args);
};
const {fixture}=require('./workspace-fixture.cjs');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createProjectSessionService}=require('../src/application/project-session-service.ts');
const {createWorkspaceService}=require('../src/application/workspace-service.ts');
const {createSessionArchiveStore}=require('../src/infrastructure/sessions/session-archive.server.ts');
const {createWorkspaceApi}=require('../src/shared/protocol/workspace-api.server.ts');
const {bindIdentity}=require('../src/application/user-actor.ts');
const {applicationChanges}=require('../src/application/application-changes.ts');
Module._load=original;
function setup(mode){
  const f=fixture(),projects=createProjectRepository(f.db),sessions=createSessionRepository(f.db),archiveRoot=path.join(f.root,'archive'),archives=createSessionArchiveStore(archiveRoot);
  const p=projects.create({name:'P',kind:'code',description:null,status:'active',rootPath:fs.realpathSync(f.a)});
  const w=f.repository.save(null,{name:'W',projects:[{rootPath:fs.realpathSync(f.a)}]},'w');
  let locked;
  const projectService=createProjectSessionService({projects,sessions,archives,imageLocked:id=>id===locked});
  const getHandle=f.runtime.getHandle;
  f.runtime.getHandle=id=>id===locked?{id}:getHandle(id);
  f.runtime.imageActivity=handle=>handle.id===locked?{active:[]}:null;
  const workspaceService=createWorkspaceService({repository:f.repository,archives,runtime:f.runtime,directories:{}});
  const owner=mode==='project'?p.id:w.id,service=mode==='project'?projectService:workspaceService;
  function create(index){return mode==='project'?sessions.create({projectId:p.id,purpose:'session '+index,agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]}):f.repository.createSession(w.id,undefined,'session '+index,'s'+index);}
  const rows=[create(0),create(1),create(2)];
  const table=mode==='project'?'sessions':'workspace_sessions';
  // Seed equal timestamps to exercise existing id tie-breaking and dense-time rebalancing.
  for(const value of rows){const row=f.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(value.id),columns=Object.keys(row);row.created_at='2026-01-01T00:00:00.000Z';f.db.prepare(`DELETE FROM ${table} WHERE id=?`).run(value.id);f.db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`).run(...columns.map(k=>row[k]));}
  let route;
  if(mode==='workspace')route=createWorkspaceApi(workspaceService);
  else{const previous=Module._load,filename=require.resolve('../src/shared/protocol/project-session-api.server.ts');delete require.cache[filename];Module._load=function(id,...args){if(id==='@/bootstrap/composition-root.server')return {services:{projectSessions:projectService}};return previous.call(this,id,...args);};try{route=require(filename).projectSessionAction;}finally{Module._load=previous;}}
  const list=()=>mode==='project'?service.list(owner):service.sessions(owner);
  async function call(id,body,etag,targetOwner=owner,origin='http://localhost'){const request=new Request('http://localhost/api/'+mode,{method:'PATCH',headers:{'content-type':'application/json',origin,...(etag?{'if-match':etag}:{})},body:JSON.stringify(body)});const response=mode==='project'?await route(request,{params:Promise.resolve({projectId:targetOwner,sessionId:id})},'organization'):await route(request,[targetOwner,'sessions',id,'organization']);return {status:response.status,...await response.json()};}
  return {...f,projects,sessions,p,w,rows,owner,table,service,archives,archiveRoot,list,call,lock:id=>{locked=id;}};
}
for(const mode of ['project','workspace'])test(`${mode} organization HTTP API reorders created_at atomically, persists reversible archive and enforces preconditions`,async()=>{
  actor={user:{id:'admin',name:'admin'}};const f=setup(mode),schema=f.db.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all();
  try{
    const initial=f.list(),descending=[...initial].reverse(),moving=descending.at(-1),target=descending[0];
    f.db.prepare(`UPDATE ${f.table} SET assistant_id='agent_plain' WHERE id=?`).run(moving.id);
    const originalRows=f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all();
    f.lock(target.id);
    const archivedWhileGenerating = await f.call(target.id,{archived:true},target.organizationETag);
    assert.equal(archivedWhileGenerating.status,409);
    assert.equal(archivedWhileGenerating.error.code,'SESSION_BUSY');
    assert.equal((await f.call(moving.id,{beforeId:target.id},moving.organizationETag)).error.code,'SESSION_BUSY');
    assert.deepEqual(f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all(),originalRows);
    f.lock(undefined);
    let changes=0;const unsubscribe=applicationChanges.subscribe(e=>{if(e.topic==='sessions')changes++;});
    try{assert.equal((await f.call(moving.id,{beforeId:target.id},moving.organizationETag)).status,200);}finally{unsubscribe();}
    assert(changes>0);assert.deepEqual(f.list().map(s=>s.id).reverse(),[moving.id,...descending.filter(s=>s.id!==moving.id).map(s=>s.id)]);
    for(const row of f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all()){const old=originalRows.find(v=>v.id===row.id);delete row.created_at;const copy={...old};delete copy.created_at;assert.deepEqual(row,copy);}
    assert.deepEqual(f.db.prepare("SELECT name,sql FROM sqlite_master ORDER BY name").all(),schema);
    let current=f.list().find(s=>s.id===moving.id);
    actor=null;try{assert.equal((await f.call(current.id,{archived:true},current.organizationETag)).status,401);}finally{actor={user:{id:'admin',name:'admin'}};}
    assert.equal((await f.call(current.id,{archived:true},current.organizationETag,f.owner,'http://other-host')).status,403);
    assert.equal((await f.call(current.id,{archived:true})).status,428);
    assert.equal((await f.call(current.id,{archived:true},'"stale"')).status,409);
    for(const invalid of [{archived:'true'},{archived:true,beforeId:null},{createdAt:'2030-01-01'},{}])assert.equal((await f.call(current.id,invalid,current.organizationETag)).status,400);
    assert.equal((await f.call(current.id,{beforeId:'outside'},current.organizationETag)).status,404);
    assert.equal((await f.call(current.id,{archived:true},current.organizationETag,'wrong-owner')).status,404);
    const beforeArchive=f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all();
    assert.equal((await f.call(current.id,{archived:true},current.organizationETag)).status,200);
    assert.equal(f.list().find(s=>s.id===current.id).archived,true);
    assert.equal(createSessionArchiveStore(f.archiveRoot).get({scope:mode,ownerId:f.owner,sessionId:current.id,userId:null}),true);
    assert.deepEqual(f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all(),beforeArchive);
    assert.equal((await f.call(current.id,{archived:false},current.organizationETag)).status,409);
    current=f.list().find(s=>s.id===current.id);
    assert.equal((await f.call(current.id,{beforeId:target.id},current.organizationETag)).status,409);
    assert.equal((await f.call(current.id,{archived:false},current.organizationETag)).status,200);
    assert.equal(f.list().find(s=>s.id===current.id).archived,false);
    // Force an insert constraint failure after DELETE and verify full transaction rollback.
    current=f.list().find(s=>s.id===current.id);const beforeFailure=f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all();
    f.db.exec(`CREATE TRIGGER reject_reorder BEFORE INSERT ON ${f.table} WHEN NEW.id='${current.id}' BEGIN SELECT RAISE(ABORT,'controlled failure'); END`);
    const oldError=console.error;console.error=()=>{};try{assert.equal((await f.call(current.id,{beforeId:null},current.organizationETag)).status,500);}finally{console.error=oldError;}
    assert.deepEqual(f.db.prepare(`SELECT * FROM ${f.table} ORDER BY id`).all(),beforeFailure);
  }finally{f.close();}
});
for(const mode of ['project','workspace'])test(`${mode} organization application API isolates guest ownership and preserves native identity/history columns`,()=>{
  actor={user:{id:'admin',name:'admin'}};const f=setup(mode);
  try{
    f.db.exec(fs.readFileSync(path.join(__dirname,'../src/infrastructure/database/users-schema.sql'),'utf8'));
    f.db.exec(fs.readFileSync(path.join(__dirname,'../src/infrastructure/database/guest-sessions-schema.sql'),'utf8'));
    for(const id of ['guest-a','guest-b'])f.db.prepare("INSERT INTO users(id,name,status,password_hash,project_ids,workspace_ids,created_at,updated_at) VALUES(?,?,'enabled','test',?,?,?,?)").run(id,id,JSON.stringify([f.p.id]),JSON.stringify([f.w.id]),'2026-01-01','2026-01-01');
    const identity=id=>({user:{id,name:id,projectIds:[f.p.id],workspaceIds:[f.w.id]}});
    const run=(id,fn)=>bindIdentity(identity(id),fn);
    const create=(id,index)=>run(id,()=>mode==='project'?f.sessions.create({projectId:f.p.id,purpose:'private',agentId:index===1?'agent_plain':'agent_default',assistantConfiguration:null,mcpIds:[],mcpSnapshots:[]}):f.repository.createSession(f.w.id,undefined,'private','guest-'+index,index===1?'agent_plain':'agent_default'));
    const a=create('guest-a',1),a2=create('guest-a',2),b=create('guest-b',1);
    const ref={kind:'pi',sessionId:'guest-native',sessionFile:path.join(f.root,'guest.jsonl'),cwd:fs.realpathSync(f.a)};
    run('guest-a',()=>mode==='project'?f.sessions.setNativeRefIfAbsent(a.id,ref):f.repository.bindNative(f.w.id,a.id,ref));
    const rows=f.db.prepare('SELECT * FROM guest_sessions ORDER BY id').all();
    run('guest-a',()=>{
      let current=f.list().find(s=>s.id===a.id);assert(current);assert(!f.list().some(s=>s.id===b.id));
      assert.throws(()=>f.service.organize(f.owner,b.id,{archived:true},current.organizationETag),e=>e.code==='NOT_FOUND');
      assert.throws(()=>f.service.organize(f.owner,a.id,{beforeId:b.id},current.organizationETag),e=>e.code==='NOT_FOUND');
      f.service.organize(f.owner,a.id,{archived:true},current.organizationETag);current=f.list().find(s=>s.id===a.id);assert(current.archived);
      f.service.organize(f.owner,a.id,{archived:false},current.organizationETag);current=f.list().find(s=>s.id===a.id);
      f.service.organize(f.owner,a.id,{beforeId:a2.id},current.organizationETag);
    });
    for(const row of f.db.prepare('SELECT * FROM guest_sessions ORDER BY id').all()){const old=rows.find(v=>v.id===row.id);const copy={...old};delete copy.created_at;delete row.created_at;assert.deepEqual(row,copy);}
    assert.equal(run('guest-b',()=>f.list().find(s=>s.id===b.id).archived),false);
    const adminRows=f.list();assert(!adminRows.some(s=>s.id===a.id));
  }finally{f.close();}
});
