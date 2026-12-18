require('./register.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { prepareToolRun } = require('../src/bootstrap/tool-configuration.server.ts');

test('Pi send exposes only selected tools, rejects unchecked native paths and restores the native definitions', async t => {
  const pi = await import('@earendil-works/pi-coding-agent');
  const ai = await import('@earendil-works/pi-ai');
  const Module = require('node:module'), load = Module._load;
  Module._load = function (name, ...args) {
    return name === '@earendil-works/pi-coding-agent' ? pi : name === '@earendil-works/pi-ai' ? ai : load.call(this, name, ...args);
  };
  let PiSessionRuntime, initializeSession;
  try {
    ({ PiSessionRuntime } = require('../src/infrastructure/pi/pi-session-runtime.server.ts'));
    ({ initializeSession } = require('./support/initialize-pi-session.ts'));
  } finally { Module._load = load; }
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'pi-tool-options-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  await fs.mkdir(cwd);
  const credentials = { async read() {}, async list() { return []; }, async modify() {}, async delete() {} };
  const models = await pi.ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
  models.registerProvider('fixture', { baseUrl: 'http://localhost', apiKey: 'fake', api: 'openai-completions', models: [{ id: 'fixture', name: 'fixture', reasoning: false, input: ['text', 'image'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 1000 }] });
  const runtime = new PiSessionRuntime(async () => ({ runtime: models, model: models.getModel('fixture', 'fixture') }));
  const manager = initializeSession('tool-options', cwd, root);
  const nativeRef = { kind: 'pi', sessionId: manager.getSessionId(), sessionFile: manager.getSessionFile(), cwd };
  const input = { session: { id: 'tool-options', nativeRef, assistantConfiguration: null, state: 'idle' }, workingDirectory: cwd, nativeCodingTools: true, allowProjectRead: true, allowProjectWrite: true };
  const handle = await runtime.restore(input);
  t.after(() => runtime.close(handle));
  const original = handle.session.getActiveToolNames();
  const originalDescription = handle.session.getToolDefinition('read').description;
  assert.deepEqual([...original].sort(), ['bash', 'edit', 'read', 'write']);
  const run = await prepareToolRun({ enabledTools: ['docx_tool', 'read', 'write'], decisionEnabled: true }, false, () => [cwd]);
  const calls = [
    { name: 'write', arguments: { path: '../blocked.txt', content: 'blocked' } },
    { name: 'write', arguments: { path: 'nested/inside.txt', content: 'allowed' } },
    { name: 'docx_tool', arguments: { path: 'document.docx', operation: 'update_doc', content: '工具已接入' } },
  ];
  let index = 0;
  function stream(call, id) {
    const stream = ai.createAssistantMessageEventStream();
    const reason = call ? 'toolUse' : 'stop';
    stream.push({ type: 'done', reason, message: { role: 'assistant', content: call ? [{ type: 'toolCall', id, ...call }] : [{ type: 'text', text: 'done' }], api: 'openai-completions', provider: 'fixture', model: 'fixture', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: reason, timestamp: Date.now() } });
    stream.end();
    return stream;
  }
  const observed = [];
  handle.session.agent.streamFunction = () => {
    observed.push(handle.session.getActiveToolNames().sort());
    return stream(calls[index++], `option-${index}`);
  };
  try { await runtime.send(handle, '验证工具', () => {}, undefined, undefined, true, false, false, run); }
  catch (error) {
    const message = handle.session.messages.findLast(item => item.role === 'assistant');
    throw new Error(`${error.message}: ${message?.errorMessage ?? ''}`, { cause: error });
  }
  assert.deepEqual(observed, Array.from({ length: 4 }, () => ['docx_tool', 'read', 'write']));
  const results = handle.session.messages.filter(message => message.role === 'toolResult');
  assert.deepEqual(results.map(result => result.isError), [true, false, false]);
  assert.equal(results[0].details.code, 'TOOL_DECISION_DENIED');
  await assert.rejects(fs.stat(join(root, 'blocked.txt')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(join(cwd, 'nested/inside.txt'), 'utf8'), 'allowed');
  assert.deepEqual(handle.session.getActiveToolNames().sort(), [...original].sort());
  assert.equal(handle.session.getToolDefinition('read').description, originalDescription);
  handle.session.agent.streamFunction = () => {
    observed.push(handle.session.getActiveToolNames());
    return stream();
  };
  await runtime.send(handle, '空工具集', () => {}, undefined, undefined, true, false, false, { enabledTools: [] });
  assert.deepEqual(observed.at(-1), []);
  assert.deepEqual(handle.session.getActiveToolNames().sort(), [...original].sort());

  // The runtime must derive attachment access from its own native identity.
  const {storeSessionFile,sessionFileDirectory}=require('../src/infrastructure/references/session-files.server.ts');
  const otherSession=`other-${manager.getSessionId()}`;
  t.after(()=>Promise.all([manager.getSessionId(),otherSession].map(id=>fs.rm(sessionFileDirectory(id),{recursive:true,force:true}))));
  const attachment=storeSessionFile(manager.getSessionId(),'guest.txt',Buffer.from('guest upload body').toString('base64'));
  const png=(await require('sharp')({create:{width:4,height:4,channels:3,background:'#336699'}}).png().toBuffer()).toString('base64');
  const image=storeSessionFile(manager.getSessionId(),'guest.png',png);
  const foreign=storeSessionFile(otherSession,'private.txt',Buffer.from('other private body').toString('base64'));
  const link=join(sessionFileDirectory(manager.getSessionId()),'escape.txt');
  await fs.symlink(foreign.readPath,link);
  const output=join(root,'personal');await fs.mkdir(output);
  const uploadedDoc=storeSessionFile(manager.getSessionId(),'editable.docx',(await fs.readFile(join(cwd,'document.docx'))).toString('base64'));
  const guestRun=await prepareToolRun({enabledTools:['read','write','docx_tool'],decisionEnabled:true},false,()=>({read:[cwd,output],write:[output]}));
  const guestCalls=[
    {name:'read',arguments:{path:attachment.readPath}},
    {name:'read',arguments:{path:image.originalPath}},
    {name:'read',arguments:{path:foreign.readPath}},
    {name:'read',arguments:{path:link}},
    {name:'write',arguments:{path:attachment.readPath,content:'changed'}},
    {name:'write',arguments:{path:join(output,'allowed.txt'),content:'allowed output'}},
    {name:'write',arguments:{path:foreign.readPath,content:'blocked'}},
    {name:'write',arguments:{path:join(cwd,'project-should-stay-readonly.txt'),content:'blocked'}},
    {name:'write',arguments:{path:join(sessionFileDirectory(manager.getSessionId()),'new.txt'),content:'new attachment file'}},
    {name:'docx_tool',arguments:{path:uploadedDoc.originalPath,operation:'update_doc',content:'edited guest document'}},
  ];
  let guestIndex=0;
  handle.session.agent.streamFunction=()=>stream(guestCalls[guestIndex++],`guest-upload-${guestIndex}`);
  const before=handle.session.messages.length;
  await runtime.send(handle,'read guest attachments',()=>{},undefined,undefined,true,false,false,guestRun);
  const guestResults=handle.session.messages.slice(before).filter(message=>message.role==='toolResult');
  assert.deepEqual(guestResults.map(result=>result.isError),[false,false,true,true,false,false,true,true,false,false],JSON.stringify(guestResults.map(result=>result.details)));
  assert(guestResults[0].content.some(item=>item.type==='text'&&item.text.includes('guest upload body')));
  assert(guestResults[1].content.some(item=>item.type==='image'),JSON.stringify(guestResults[1]));
  for(const result of [guestResults[2],guestResults[3],guestResults[6],guestResults[7]])assert.equal(result.details.code,'TOOL_DECISION_DENIED');
  assert.equal(await fs.readFile(attachment.readPath,'utf8'),'changed');
  assert.notDeepEqual(await fs.readFile(uploadedDoc.originalPath),await fs.readFile(join(cwd,'document.docx')));
  assert.equal(await fs.readFile(foreign.readPath,'utf8'),'other private body');
  await assert.rejects(fs.stat(join(cwd,'project-should-stay-readonly.txt')),{code:'ENOENT'});
  // Re-uploading the same source must keep the edited working attachment.
  storeSessionFile(manager.getSessionId(),'guest.txt',Buffer.from('guest upload body').toString('base64'),undefined,true);
  assert.equal(await fs.readFile(attachment.readPath,'utf8'),'changed');
  assert.equal(await fs.readFile(join(output,'allowed.txt'),'utf8'),'allowed output');
  assert.deepEqual(handle.session.getActiveToolNames().sort(),[...original].sort());
});
