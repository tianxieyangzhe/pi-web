const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./workspace-fixture.cjs');
const {workspaceApi}=require('../web/api/workspace-client.ts');
const {createWorkspaceApi}=require('./support/controlled-workspace-api.cjs');

test('directory picker creates one child without modifying project or workspace records',async t=>{
 const f=fixture();t.after(()=>f.close());
 const fs=require('node:fs'),path=require('node:path');
 const handler=createWorkspaceApi(f.service);
 const post=body=>handler(new Request('http://localhost/api/workspaces/directories',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),['directories']);
 const browse=dir=>handler(new Request('http://localhost/api/workspaces/directories?path='+encodeURIComponent(dir)),['directories']);
 const parent=(await (await browse(f.a)).json()).data.path;
 const name='项目 甲',child=path.join(parent,name);
 const result=await post({parent,name});
 assert.equal(result.status,201);assert.deepEqual((await result.json()).data,{path:child});
 assert.ok(fs.statSync(child).isDirectory());
 const list=await browse(parent);
 assert.deepEqual((await list.json()).data.directories,[{name,path:child}]);
 fs.writeFileSync(path.join(f.a,'file'),'keep');
 for(const value of [name,'file'])assert.equal((await post({parent,name:value})).status,409);
 assert.equal(fs.readFileSync(path.join(f.a,'file'),'utf8'),'keep');
 for(const value of ['', ' ','.','..','../outside','a/b','a\\b','a\0b',null])assert.equal((await post({parent:f.a,name:value})).status,400);
 assert.equal((await post({parent:'relative',name})).status,400);
 assert.equal((await post({parent:f.a,name,recursive:true})).status,400);
 assert.equal((await post({parent:path.join(f.a,'missing'),name})).status,422);
 assert.deepEqual(fs.readdirSync(f.a).sort(),['file',name].sort());
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM projects').get().n,0);
 assert.deepEqual(f.repository.list(),[]);
});

test('settings save projects read from DTO using only writable fields and preserves identities through HTTP',async()=>{
 const f=fixture(),originalFetch=global.fetch,requests=[];
 try{
  const handler=createWorkspaceApi(f.service);
  global.fetch=async(url,init)=>{
   const request=new Request('http://localhost'+url,init);
   requests.push({method:request.method,body:await request.clone().json(),etag:request.headers.get('if-match')});
   const segments=new URL(request.url).pathname.split('/').slice(3).filter(Boolean).map(decodeURIComponent);
   return handler(request,segments);
  };
  const created=await workspaceApi.save(null,{name:'Before',projects:[{rootPath:f.a},{rootPath:f.b}]},undefined,'create');
  // Use the complete read DTO, including read-only project fields, as settings source.
  const updated=await workspaceApi.save(created.id,{...created,name:'After'},created.writeETag,'update');
  const sent=requests.at(-1);
  assert.equal(sent.method,'PUT');assert.equal(sent.etag,created.writeETag);
  assert.deepEqual(Object.keys(sent.body).sort(),['name','projects']);
  assert.deepEqual(sent.body.projects,created.projects.map(({id,rootPath})=>({id,rootPath})));
  assert.equal(updated.name,'After');assert.equal(updated.defaultProjectId,created.projects[0].id);
  assert.deepEqual(updated.projects.map(p=>p.id),created.projects.map(p=>p.id));
  const session=f.service.createSession(created.id,{defaultProjectId:created.projects[1].id},'chosen-primary');
  const reordered=await workspaceApi.save(created.id,{name:'After',projects:[...updated.projects].reverse()},updated.writeETag,'reorder');
  assert.equal(reordered.defaultProjectId,created.projects[1].id);assert.equal(f.repository.session(created.id,session.id).defaultProjectId,created.projects[1].id);
  const fallback=f.service.createSession(created.id,{},'first-member');assert.equal(fallback.defaultProjectId,reordered.projects[0].id);
  const retried=f.service.createSession(created.id,{},'first-member');assert.equal(retried.id,fallback.id);
  // Keep server validation strict for malformed direct callers.
  const invalid=await handler(new Request('http://localhost/api/workspaces/'+created.id,{method:'PUT',headers:{'content-type':'application/json','if-match':reordered.writeETag},body:JSON.stringify({name:'Bad',projects:updated.projects.map(({id,rootPath})=>({id,rootPath})),defaultProjectIndex:0})}),[created.id]);
  assert.equal(invalid.status,400);assert.equal((await invalid.json()).error.code,'INVALID_INPUT');
  assert.equal(f.repository.get(created.id).name,'After');
 }finally{global.fetch=originalFetch;f.close();}
});
