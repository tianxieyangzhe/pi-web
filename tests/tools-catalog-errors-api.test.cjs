require('./register.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');

test('GET tools preserves cross-module authentication and permission errors, while catalog failures remain 503',async()=>{
  const routePath=require.resolve('../src/app/api/tools/route.ts');
  const load=Module._load;
  let failure=null;
  Module._load=function(name,...args){
    if(name==='@/application/user-actor')return {
      withUserRequest(_request,action){if(failure)throw failure;return action();},
      currentIdentity:()=>null,assertAdminActor(){},
    };
    if(name==='@/bootstrap/tool-configuration.server')return {getToolCatalog:()=>({items:[]}),getGuestToolCatalog:()=>({items:[]})};
    return load.call(this,name,...args);
  };
  delete require.cache[routePath];
  let GET;
  try{({GET}=require(routePath));}finally{Module._load=load;delete require.cache[routePath];}
  for(const [code,status] of [['UNAUTHENTICATED',401],['FORBIDDEN',403],['SERVICE_RESTART_REQUIRED',503]]){
    failure=Object.assign(new Error(code),{name:'DomainError',code,status,recoverable:true});
    const response=GET(new Request('http://localhost/api/tools'));
    assert.equal(response.status,status);
    assert.equal((await response.json()).error.code,code);
  }
  failure=new Error('internal configuration failure');
  const unavailable=GET(new Request('http://localhost/api/tools'));
  assert.equal(unavailable.status,503);
  assert.equal((await unavailable.json()).error.code,'TOOL_CATALOG_UNAVAILABLE');
  failure=null;
  const success=GET(new Request('http://localhost/api/tools'));
  assert.equal(success.status,200);
  assert.deepEqual((await success.json()).data,{items:[]});
  assert.equal(success.headers.get('cache-control'),'no-store');
});
