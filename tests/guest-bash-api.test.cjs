require('./register.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const Module = require('node:module');

test('guest workspace message API runs administrator-granted controlled bash in Pi and enforces search, paths, syntax, limits and cancellation', { timeout: 30000 }, async t => {
  const pi = await import('@earendil-works/pi-coding-agent');
  const ai = await import('@earendil-works/pi-ai');
  let f, auth, guestCookie, onProcess;
  const processes = new Set(), childProcess = require('node:child_process'), spawn = childProcess.spawn;
  childProcess.spawn = (...args) => {
    const child = spawn(...args); processes.add(child); child.once('close', () => processes.delete(child));
    onProcess?.(); return child;
  };
  t.after(() => { childProcess.spawn = spawn; });
  const load = Module._load;
  Module._load = function(name, ...args) {
    if (name === '@earendil-works/pi-coding-agent') return pi;
    if (name === '@earendil-works/pi-ai') return ai;
    if (name === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode: true }) };
    if (name === '@/bootstrap/users.server') return { getUserAuth: () => auth };
    if (name === '@/infrastructure/application-config-root') return { get applicationConfigRoot() { return f.root; } };
    return load.call(this, name, ...args);
  };
  t.after(() => { Module._load = load; });
  const { fixture } = require('./workspace-fixture.cjs');
  const { createWorkspaceApi } = require('../src/shared/protocol/workspace-api.server.ts');
  const { withUserRequest } = require('../src/application/user-actor.ts');
  const { prepareToolRun, getGuestToolCatalog, getToolCatalog } = require('../src/bootstrap/tool-configuration.server.ts');
  f = fixture({ prepareTools: prepareToolRun });
  const { PiSessionRuntime } = require('../src/infrastructure/pi/pi-session-runtime.server.ts');
  const { initializeSession } = require('./support/initialize-pi-session.ts');
  const credentials = { async read() {}, async list() { return []; }, async modify() {}, async delete() {} };
  const models = await pi.ModelRuntime.create({ credentials, modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
  models.registerProvider('fixture', { baseUrl: 'http://localhost', apiKey: 'fake', api: 'openai-completions', models: [{ id: 'fixture', name: 'fixture', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 2000000, maxTokens: 1000 }] });
  const runtime = new PiSessionRuntime(async () => ({ runtime: models, model: models.getModel('fixture', 'fixture') }));
  // Production initialization is replaced only to keep native files in this test's
  // temporary directory. Restore, messages, tool registration and execution are real.
  runtime.initializeProject = async (input, commit) => {
    const manager = initializeSession(input.session.id, input.workingDirectory, join(f.root, 'native'));
    const ref = commit({ kind: 'pi', sessionId: manager.getSessionId(), sessionFile: manager.getSessionFile(), cwd: input.workingDirectory });
    return runtime.restore({ ...input, session: { ...input.session, nativeRef: ref } });
  };
  f.service = require('../src/application/workspace-service.ts').createWorkspaceService({ repository: f.repository, directories: require('../src/infrastructure/workspaces/directories.server.ts').workspaceDirectories, runtime, prepareTools: prepareToolRun });
  const schema = name => require('node:fs').readFileSync(join(__dirname, '../src/infrastructure/database', name), 'utf8');
  f.db.exec(schema('users-schema.sql') + schema('guest-sessions-schema.sql'));
  require('../src/infrastructure/database/user-repository.ts').initializeAdmin(f.db);
  const projects = require('../src/infrastructure/database/project-repository.ts').createProjectRepository(f.db);
  const project = projects.create({ name: 'Independent', rootPath: f.a, kind: 'code', status: 'active', description: null });
  const w = f.repository.save(null, { name: 'W', projects: [{ rootPath: f.a }, { rootPath: f.b }] }, 'w');
  const { createUserRepository } = require('../src/infrastructure/database/user-repository.ts');
  const { createUserAuthService } = require('../src/application/user-auth-service.ts');
  const { createUserManagementService } = require('../src/application/user-management-service.ts');
  const { userPasswords } = require('../src/infrastructure/auth/user-passwords.server.ts');
  const users = createUserRepository(f.db, () => true);
  auth = createUserAuthService({ users, guestMode: true, passwords: userPasswords,
    credentials: require('../src/infrastructure/auth/user-credentials.server.ts').createUserCredentials(require('node:crypto').randomBytes(32)),
    activities: require('../src/infrastructure/auth/user-activities.server.ts').userActivities });
  auth.initialize();
  const admin = await auth.login({ name: 'admin', password: 'admin' });
  const management = createUserManagementService({ users, auth, passwords: userPasswords, guestMode: true,
    createDirectory: name => require('../src/infrastructure/auth/user-directories.server.ts').createUserDirectories(f.root).create(name),
    validateScope() {}, validateTools(tools) { assert.ok(tools.every(id => getGuestToolCatalog().items.some(item => item.id === id))); } });
  const guest = await management.create(admin.cookie, { name: 'Guest', password: '123456', projectIds: [project.id], workspaceIds: [w.id], allowedTools: ['bash'] });
  assert.deepEqual(guest.allowedTools, ['bash'], 'the administrator selects bash while creating a guest');
  const login = await auth.login({ name: 'Guest', password: '123456', clientId: require('node:crypto').randomBytes(32).toString('base64url') });
  guestCookie = login.cookie;
  const as = action => withUserRequest(new Request('http://localhost/api', { headers: { cookie: 'user_auth=' + guestCookie } }), action);
  const bash = getGuestToolCatalog().items.find(item => item.id === 'bash');
  assert.ok(bash, 'administrator create/edit candidates must include controlled bash');
  assert.equal(bash.available, true); assert.equal(bash.defaultSelected, false); assert.deepEqual(bash.incompatibleWith, []);
  assert.ok(getToolCatalog().items.find(item => item.id === 'bash').incompatibleWith.includes('path_decision'));
  await fs.mkdir(join(f.a, 'src'));
  await fs.writeFile(join(f.a, 'src/a.txt'), 'createSession one\nignore\ncreateSession two\n');
  await fs.writeFile(join(f.b, 'other.txt'), 'second member\n');
  const dependency=join(f.root,'dependency');await fs.mkdir(dependency);
  await fs.writeFile(join(dependency,'shared.txt'),'unregistered dependency\n');
  await fs.writeFile(join(dependency,'.env'),'DEPENDENCY_SECRET\n');
  await fs.symlink(dependency,join(f.root,'linked-dependency'));
  const otherUser=join(f.root,'users','Other');await fs.mkdir(otherUser,{recursive:true});
  await fs.writeFile(join(otherUser,'secret.txt'),'other user secret');
  await fs.writeFile(join(f.a, '.env'), 'TOP_SECRET\n');
  await fs.writeFile(join(f.a, '.visible'), 'hidden normal\n');
  await fs.writeFile(join(f.a, '.gitignore'), 'ignored.txt\n');
  await fs.writeFile(join(f.a, 'ignored.txt'), 'TOP_SECRET\n');
  await fs.writeFile(join(f.a, 'binary.dat'), Buffer.from('createSession\0binary'));
  await fs.writeFile(join(f.root, 'outside.txt'), 'TOP_SECRET\n');
  await fs.symlink(join(f.root, 'outside.txt'), join(f.a, 'link.txt'));
  await fs.writeFile(join(f.a, 'large.txt'), ('abc\n').repeat(200000));
  const session = as(() => f.service.createSession(w.id, {}, 's'));
  const opened = await as(() => f.service.open(w.id, session.id));
  const handle = runtime.getHandle(session.id);
  const nativeBash = handle.session.getToolDefinition('bash').description;
  const extraCleanups = [];
  t.after(async () => { for (const cleanup of extraCleanups) await cleanup(); f.service.close(session.id, opened.leaseId); await runtime.close(handle); f.close(); });
  const api = createWorkspaceApi(f.service);
  let index = 0;
  async function call(command, options = {}, interrupt = false) {
    let interruption;
    const unsubscribe = handle.session.subscribe(event => {
      if (interrupt === true && event.type === 'tool_execution_start') interruption = new Promise((resolve, reject) => setTimeout(() => { as(() => f.service.interrupt(w.id, session.id)).then(resolve, reject); }, 5));
    });
    onProcess = interrupt === 'process' ? () => {
      onProcess = undefined;
      interruption = new Promise((resolve, reject) => setTimeout(() => { as(() => f.service.interrupt(w.id, session.id)).then(resolve, reject); }, 0));
    } : undefined;
    const callId = 'call-' + ++index; let issued = false, active, definition;
    function stream(content, reason) {
      const stream = ai.createAssistantMessageEventStream();
      stream.push({ type: 'done', reason, message: { role: 'assistant', content, api: 'openai-completions', provider: 'fixture', model: 'fixture', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: reason, timestamp: Date.now() } });
      stream.end(); return stream;
    }
    handle.session.agent.streamFunction = () => {
      active = handle.session.getActiveToolNames(); definition = handle.session.getToolDefinition('bash').description;
      if (issued) return stream([{ type: 'text', text: 'done' }], 'stop');
      issued = true;
      return stream([{ type: 'toolCall', id: callId, name: 'bash', arguments: { command, ...options } }], 'toolUse');
    };
    const response = await api(new Request(`http://localhost/api/workspaces/${w.id}/sessions/${session.id}/messages`, {
      method: 'POST', headers: { origin: 'http://localhost', host: 'localhost', cookie: 'user_auth=' + guestCookie, 'content-type': 'application/json', 'idempotency-key': 'm' + index, 'x-session-lease-id': opened.leaseId }, body: JSON.stringify({ content: 'Search project' }),
    }), [w.id, 'sessions', session.id, 'messages']);
    assert.equal(response.status, 202, JSON.stringify(await response.json()));
    // Await the accepted controlled model turn and application settlement.
    for (let tries = 0; tries < 1000 && (await as(() => f.service.session(w.id, session.id))).allowedActions.includes('interrupt'); tries++) await new Promise(resolve => setTimeout(resolve, 5));
    if (interruption) await interruption;
    unsubscribe(); onProcess = undefined;
    assert.equal(processes.size, 0, 'the accepted turn must settle all owned children before returning idle');
    const result = handle.session.messages.findLast(message => message.role === 'toolResult' && message.toolCallId === callId);
    assert.ok(result, command + '\n' + JSON.stringify(handle.session.messages.filter(message => message.role === 'toolResult').slice(-2)));
    const granted = auth.authenticate(guestCookie).user.allowedTools;
    assert.deepEqual(active, granted);
    if (granted.includes('bash')) assert.match(definition, /受控命令语法/);
    assert.equal(handle.session.getToolDefinition('bash').description, nativeBash, 'the controlled per-turn override must restore the original native definition');
    return result;
  }
  let result = await call("ls src && rg -n -F 'createSession' src | head -n 1");
  assert.equal(result.isError, false, JSON.stringify(result)); assert.match(result.details.stdout, /src\/a.txt:1:createSession one/);
  assert.equal(result.details.groups[1].stages[0].termination, 'downstream_closed');
  result = await call('rg --files --hidden . | sort');
  assert.equal(result.isError, false); assert.match(result.details.stdout, /\.visible/); assert.ok(!/\.env|ignored.txt|link.txt/.test(result.details.stdout));
  result = await call("rg -F 'TOP_SECRET' ."); assert.equal(result.details.exitCode, 1); assert.equal(result.details.stdout, '');
  result = await call('rg --files src | head -n 20 | wc -l'); assert.equal(result.details.stdout, '1\n');
  result = await call(`cat '${join(f.b, 'other.txt')}'`); assert.equal(result.details.stdout, 'second member\n');
  result = await call(`cat '${join(dependency,'shared.txt')}'`);assert.equal(result.isError,false,JSON.stringify(result));assert.equal(result.details.stdout,'unregistered dependency\n');
  assert.equal(f.repository.get(w.id).projects.length,2,'dependency is not registered as a workspace member');
  const dependencyRun=await prepareToolRun({enabledTools:['read','write'],decisionEnabled:true},false,()=>({read:[f.a,f.b,join(f.root,'users/Guest')],write:[join(f.root,'users/Guest')],siblingProjects:[f.a,f.b]}));
  assert.equal((await dependencyRun.checkPath([join(dependency,'shared.txt')])).allowed,true);
  assert.equal((await dependencyRun.checkWritePath([join(dependency,'shared.txt')])).allowed,false);
  const independentRun=await prepareToolRun({enabledTools:['read'],decisionEnabled:true},false,()=>({read:[f.a,join(f.root,'users/Guest')],write:[join(f.root,'users/Guest')]}));
  assert.equal((await independentRun.checkPath([join(dependency,'shared.txt')])).allowed,false);
  result = await call("rg -n -i -e 'CREATESESSION' -g '*.txt' src"); assert.equal(result.details.exitCode, 0); assert.match(result.details.stdout, /:3:createSession two/);
  result = await call("rg -c -F 'createSession' src"); assert.equal(result.details.stdout, 'src/a.txt:2\n');
  result = await call("rg -l -F 'createSession' src"); assert.equal(result.details.stdout, 'src/a.txt\n');
  result = await call("rg -n -m 1 -F 'createSession' src src/a.txt"); assert.equal(result.details.stdout, 'src/a.txt:1:createSession one\n');
  result = await call("rg '[' src && cat src/a.txt"); assert.equal(result.isError, false); assert.equal(result.details.exitCode, 2); assert.equal(result.details.groups[1].skipped, true); assert.ok(result.details.stderr);
  result = await call('head -n0 src/a.txt && pwd'); assert.equal(result.details.stdout, f.a + '\n');
  const ownFile = join(await fs.realpath(join(f.root, 'users/Guest')), 'ordinary.key');
  await fs.writeFile(ownFile, 'ordinary visitor output\n');
  result = await call(`cat '${ownFile}'`); assert.equal(result.details.stdout, 'ordinary visitor output\n');
  result = await call("rg -F 'nonexistent' src && cat src/a.txt"); assert.equal(result.details.exitCode, 1); assert.equal(result.details.groups[1].skipped, true);
  result = await call("cat src/a.txt | tail -n2 | sort -r | uniq -c | cut -d ' ' -f 1"); assert.equal(result.isError, false);
  for (const [command, code] of [
    [`cat '${join(dependency,'.env')}'`,'TOOL_DECISION_DENIED'],
    [`cat '${join(f.root,'linked-dependency/shared.txt')}'`,'TOOL_DECISION_DENIED'],
    [`cat '${join(otherUser,'secret.txt')}'`,'TOOL_DECISION_DENIED'],
    ['pwd && cat ../outside.txt', 'TOOL_DECISION_DENIED'], ['cat .env', 'TOOL_DECISION_DENIED'], ['cat link.txt', 'TOOL_DECISION_DENIED'],
    ['ls src && node -e hi', 'BASH_COMMAND_DENIED'], ['cat src/a.txt > stolen.txt', 'BASH_SYNTAX_DENIED'], ['pwd; ls', 'BASH_SYNTAX_DENIED'], ['pwd || ls', 'BASH_SYNTAX_DENIED'],
    ['rg --pre sh test src', 'BASH_ARGUMENT_DENIED'], ['tail -f src/a.txt', 'BASH_ARGUMENT_DENIED'], ['cat large.txt', 'LIMIT_EXCEEDED'],
  ]) {
    result = await call(command); assert.equal(result.isError, true, command); assert.equal(result.details.code, code, JSON.stringify(result));
    if (command.startsWith('pwd &&') || command.includes('node -e')) assert.equal(result.details.stdout, '', 'whole-plan preflight must prevent earlier reads');
  }
  await assert.rejects(fs.stat(join(f.a, 'stolen.txt')), { code: 'ENOENT' });
  result = await call("cat src/a.txt | rg -F '$HOME;$(touch bad)' | wc -l"); assert.equal(result.details.stdout, '0\n');
  result = await call('cat large.txt', { timeout: 0.001 }); assert.equal(result.details.code, 'EXECUTION_TIMEOUT');
  result = await call('pwd', { timeout: 121 }); assert.equal(result.details.code, 'INVALID_INPUT');
  await fs.writeFile(join(f.a, 'cancel.txt'), Buffer.alloc(8 * 1024 * 1024, 'x'));
  result = await call("rg -F 'nonexistent' cancel.txt && cat src/a.txt", {}, true);
  assert.equal(result.isError, true); assert.equal(result.details.code, 'EXECUTION_CANCELLED', JSON.stringify(result));
  result = await call("cat cancel.txt | rg -F 'nonexistent' && cat src/a.txt", {}, 'process');
  assert.equal(result.isError, true); assert.equal(result.details.code, 'EXECUTION_CANCELLED', JSON.stringify(result));
  const tree = await as(() => f.service.messages(w.id, session.id));
  assert.ok(JSON.stringify(tree).includes('guest-controlled'), 'controlled command results must persist in the owning Pi tree');
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM workspace_sessions').get().n, 0);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM guest_sessions').get().n, 1);
  // The independent-project application message API uses the same controlled
  // implementation, and must write its result to its own guest-owned Pi tree.
  const sessions = require('../src/infrastructure/database/session-repository.ts').createSessionRepository(f.db);
  const agents = require('../src/infrastructure/database/agent-repository.ts').createAgentRepository(f.db);
  const catalog = require('../src/application/catalog-service.ts').createCatalogService({ projects, agents, mcps: { list: () => [] }, normalizeProjectRoot: value => value });
  const projectSessions = require('../src/application/project-session-service.ts').createProjectSessionService({ projects, sessions });
  const execution = require('../src/application/session-execution-service.ts').createSessionExecutionService({ projects, sessions, catalog, runtime });
  const tools = require('../src/application/session-tools-service.ts').createSessionToolsService({ projects, sessions, catalog, runtime, execution, prepareTools: prepareToolRun, assertWritable() {}, present: value => value });
  const ps = as(() => projectSessions.create(project.id, {}, 'project-session'));
  const po = await as(() => execution.open(ps.id, 'open'));
  const ph = runtime.getHandle(ps.id);
  assert.equal(ph.session.getToolDefinition('generate_image'), undefined);
  assert.equal(ph.session.getToolDefinition('edit_image'), undefined);
  extraCleanups.push(async () => { as(() => execution.closeLease(ps.id, po.leaseId)); await runtime.close(ph); });
  let issued = false;
  ph.session.agent.streamFunction = () => {
    const stream = ai.createAssistantMessageEventStream(), first = !issued; issued = true;
    assert.deepEqual(ph.session.getActiveToolNames(), ['bash']);
    stream.push({ type: 'done', reason: first ? 'toolUse' : 'stop', message: { role: 'assistant', content: first ? [{ type: 'toolCall', id: 'independent-bash', name: 'bash', arguments: { command: "rg -n -F 'createSession' src" } }] : [{ type: 'text', text: 'done' }], api: 'openai-completions', provider: 'fixture', model: 'fixture', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: first ? 'toolUse' : 'stop', timestamp: Date.now() } });
    stream.end(); return stream;
  };
  const accepted = await as(() => tools.accept(project.id, ps.id, { content: 'Search independent project' }, 'project-message', po.leaseId));
  assert.equal(accepted.accepted, true);
  for (let tries = 0; tries < 1000 && tools.running(accepted.operationId); tries++) await new Promise(resolve => setTimeout(resolve, 5));
  const pr = ph.session.messages.findLast(message => message.role === 'toolResult');
  assert.equal(pr.isError, false, JSON.stringify(pr)); assert.equal(pr.details.mode, 'guest-controlled'); assert.match(pr.details.stdout, /src\/a.txt:1:createSession one/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM guest_sessions WHERE scope='project'").get().n, 1);
  await auth.logout(guestCookie);
  await management.update(admin.cookie, guest.id, `"user:${guest.id}:1"`, { status: 'enabled', projectIds: [], workspaceIds: [w.id], allowedTools: [] });
  guestCookie = (await auth.login({ name: 'Guest', password: '123456', clientId: require('node:crypto').randomBytes(32).toString('base64url') })).cookie;
  result = await call('pwd');
  assert.equal(result.isError, true); assert.match(JSON.stringify(result.content), /not found|not available|不存在/i, 'removing the administrator grant must remove bash from the next turn');
});
