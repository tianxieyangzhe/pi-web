require('./register.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const {zipSync,strToU8}=require('fflate');
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'admin-file-api-')));
let guestMode=true,identity={user:{id:'admin',name:'admin'}};
const revealed=[],load=Module._load;
Module._load=function(name,...args){
 if(name==='@/bootstrap/users.server')return {getUserAuth:()=>({authenticate:()=>identity})};
 if(name==='@/infrastructure/auth/user-settings.server')return {getUserSettings:()=>({guestMode})};
 if(name==='@/infrastructure/database/project-repository.server')return {projectRepository:{get(){throw Error('host files must not query projects');}}};
 if(name==='@/infrastructure/projects/reveal-file.server')return {revealFile:async locator=>{revealed.push(locator);return {opened:true};}};
 return load.call(this,name,...args);
};
let routes;
try{routes=Object.fromEntries(['content','download','open'].map(action=>[action,require('../src/app/api/files/'+action+'/route.ts')]));}finally{Module._load=load;}
function call(action,locator){return routes[action][action==='open'?'POST':'GET'](new Request('http://localhost/api/files/'+action+(locator===undefined?'':'?path='+encodeURIComponent(locator)),{method:action==='open'?'POST':'GET',headers:{origin:'http://localhost'}}));}
const text=path.join(root,'outside.txt');fs.writeFileSync(text,'项目与会话目录之外的原文');
test('admin host file HTTP enforces authentication and role before accessing paths',async()=>{
 for(const action of ['content','download','open']){
  identity=null;assert.equal((await call(action,text)).status,401);
  identity={user:{id:'guest',name:'visitor'}};assert.equal((await call(action,text)).status,403);
 }
 identity={user:{id:'admin',name:'admin'}};assert.equal(revealed.length,0);
});
test('admin and trusted single-user HTTP preview/download/open external files without Session or Project',async()=>{
 for(const mode of [true,false]){
  guestMode=mode;identity=mode?{user:{id:'admin',name:'admin'}}:null;
  const response=await call('content',text);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const data=(await response.json()).data;assert.equal(data.path,'outside.txt');assert.equal(data.content,fs.readFileSync(text,'utf8'));assert(!JSON.stringify(data).includes(root));
  const download=await call('download',text);assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/attachment/);assert.equal(await download.text(),fs.readFileSync(text,'utf8'));
  assert.equal((await call('open',text)).status,200);assert.equal(revealed.at(-1),text);
 }
 guestMode=true;identity={user:{id:'admin',name:'admin'}};
});
test('host HTTP validates paths, ordinary files, sensitive ancestors and symlink targets',async()=>{
 fs.writeFileSync(path.join(root,'.env'),'secret');fs.mkdirSync(path.join(root,'.ssh'));fs.writeFileSync(path.join(root,'.ssh','config'),'secret');
 fs.symlinkSync(text,path.join(root,'ordinary-link'));fs.symlinkSync(path.join(root,'.env'),path.join(root,'secret-link'));
 for(const action of ['content','download','open']){
  for(const p of [undefined,'','relative.txt',text+'\0'])assert.equal((await call(action,p)).status,400);
  assert.equal((await call(action,path.join(root,'missing'))).status,404);
  assert.equal((await call(action,root)).status,400);
  for(const p of ['.env','.ssh/config','secret-link'])assert.equal((await call(action,path.join(root,p))).status,403);
  assert.equal((await call(action,path.join(root,'ordinary-link'))).status,200);
 }
 assert.equal(fs.readFileSync(path.join(root,'.env'),'utf8'),'secret');
});
test('host HTTP supports session storage, Office/images and cancellable large downloads',async()=>{
 fs.mkdirSync(path.join(root,'.data','session-files'),{recursive:true});const attachment=path.join(root,'.data','session-files','attachment.txt');fs.writeFileSync(attachment,'attachment');assert.equal((await call('content',attachment)).status,200);
 const doc=path.join(root,'report.docx');fs.writeFileSync(doc,zipSync({'word/document.xml':strToU8('<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>文档内容</w:t></w:r></w:p></w:body></w:document>')}));
 const office=(await (await call('content',doc)).json()).data;assert.equal(office.format,'docx');assert.equal(office.blocks[0].text,'文档内容');
 const image=path.join(root,'image.png');fs.writeFileSync(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));assert.equal((await (await call('content',image)).json()).data.format,'image');
 const large=path.join(root,'large');const fd=fs.openSync(large,'w');fs.ftruncateSync(fd,50_000_001);fs.closeSync(fd);
 const preview=(await (await call('content',large)).json()).data;assert.equal(preview.format,'binary');assert.equal(preview.size,50_000_001);
 const download=await call('download',large);assert.equal(download.status,200);assert.equal(download.headers.get('content-length'),'50000001');await download.body.cancel();
});
test.after(()=>fs.rmSync(root,{recursive:true,force:true}));
