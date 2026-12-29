require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./workspace-fixture.cjs');
const {usersSchema,guestSessionsSchema}=require('../src/infrastructure/database/schema.server.ts');
const {createProjectRepository}=require('../src/infrastructure/database/project-repository.ts');
const {createSessionRepository}=require('../src/infrastructure/database/session-repository.ts');
const {createSessionExecutionService}=require('../src/application/session-execution-service.ts');
const {createCatalogService}=require('../src/application/catalog-service.ts');
const {createWorkspaceApi}=require('../src/shared/protocol/workspace-api.server.ts');

test('resource deletion removes only owned database rows, rolls back failures and ends idle leases',async t=>{
 const f=fixture();t.after(()=>f.close());
 const {db,service,runtime}=f;
 db.exec(usersSchema+guestSessionsSchema);
 const projects=createProjectRepository(db),sessions=createSessionRepository(db);
 const agents=require('../src/infrastructure/database/agent-repository.ts').createAgentRepository(db);
 const execution=createSessionExecutionService({sessions,projects,runtime,catalog:{getAgent:id=>agents.get(id),getMcp:()=>null}});
 const catalog=createCatalogService({projects,agents:{},mcps:{},normalizeProjectRoot:value=>value,deletion:execution.deletion});
 const p=catalog.createProject({name:'P',rootPath:f.a}),etag=catalog.presentProject(p).writeETag;
 const w=await service.save(null,{name:'W',projects:[{rootPath:f.a},{rootPath:f.b}]},'w');
 const keep=path.join(f.a,'keep.jsonl');fs.writeFileSync(keep,'keep');
 const ps=sessions.create({projectId:p.id,purpose:'p',agentId:null,mcpIds:[],mcpSnapshots:[]});
 const ws=service.createSession(w.id,{},'s');
 db.prepare(`INSERT INTO users(id,name,status,project_ids,workspace_ids,created_at,updated_at,password_hash) VALUES('u','user','enabled',?,?,'t','t','x')`).run(JSON.stringify([p.id]),JSON.stringify([w.id]));
 for(const [scope,project,workspace,member] of [['project',p.id,null,null],['workspace',null,w.id,w.defaultProjectId]]){
  db.prepare(`INSERT INTO agents(id,name,scope,project_id,workspace_id,prompt_mode,status,created_at,updated_at) VALUES(?,'test',?,?,?,'inherit','active','t','t')`).run(scope,scope,project,workspace);
  db.prepare(`INSERT INTO agent_project_contents(agent_id,project_id,workspace_id) VALUES(?,?,?)`).run(scope,project??member,workspace);
  db.prepare(`INSERT INTO guest_sessions(id,user_id,scope,project_id,workspace_id,default_project_id,assistant_id,create_request_key,create_request_sha256,created_at,updated_at) VALUES(?,'u',?,?,?,?,?,?,?,'t','t')`).run(scope,scope,project,workspace,member,scope,workspace,workspace?'a'.repeat(64):null);
 }
 const ended=[];
 for(const [owner,id,lease] of [[execution,ps.id,await execution.open(ps.id,'open')],[service,ws.id,await service.open(w.id,ws.id)]]){
  owner.events.subscribe(id,lease.leaseId,frame=>{if(frame.data.type==='session_closed')ended.push(frame.data.payload.reason);},()=>{});
 }
 const remove=tag=>createWorkspaceApi(service)(new Request(`http://localhost/api/workspaces/${w.id}`,{method:'DELETE',headers:{'if-match':tag}}),[w.id]);
 const count=table=>db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
 assert.equal((await remove('')).status,428);
 assert.equal((await remove('stale')).status,409);
 runtime.isBusy=()=>true;
 assert.throws(()=>catalog.deleteProject(p.id,etag),{code:'SESSION_BUSY'});
 assert.equal((await remove(w.writeETag)).status,409);
 runtime.isBusy=()=>false;
 db.exec(`CREATE TRIGGER fail_delete BEFORE DELETE ON workspaces BEGIN SELECT RAISE(ABORT,'controlled failure'); END;`);
 assert.throws(()=>service.deleteWorkspace(w.id,w.writeETag),/controlled failure/);
 assert.equal(count('guest_sessions'),2);assert.equal(count('workspace_projects'),2);assert.equal(count('workspace_sessions'),1);
 assert.equal(count('agent_project_contents'),2);assert.deepEqual(ended,[]);
 db.exec('DROP TRIGGER fail_delete');
 const res=await remove(w.writeETag);assert.equal(res.status,200);assert.deepEqual((await res.json()).data,{deleted:true});
 assert.equal((await remove(w.writeETag)).status,404);
 for(const table of ['workspaces','workspace_projects','workspace_sessions'])assert.equal(count(table),0);
 assert.equal(count('sessions'),1);assert.equal(count('guest_sessions'),1);assert.equal(count('agent_project_contents'),1);
 assert.deepEqual(db.prepare('SELECT project_ids,workspace_ids,revision FROM users WHERE id=?').get('u'),{project_ids:JSON.stringify([p.id]),workspace_ids:'[]',revision:2});
 assert.deepEqual(ended,['deleted']);
 catalog.deleteProject(p.id,etag);
 for(const table of ['projects','sessions','guest_sessions','agent_project_contents'])assert.equal(count(table),0);
 assert.equal(count('agents'),2);assert.equal(db.prepare('SELECT project_ids FROM users WHERE id=?').get('u').project_ids,'[]');
 assert.deepEqual(ended,['deleted','deleted']);assert.equal(f.handles.size,0);
 assert.deepEqual(db.pragma('foreign_key_check'),[]);assert.equal(fs.readFileSync(keep,'utf8'),'keep');
});
