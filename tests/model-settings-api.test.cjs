require('./register.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

async function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'model-settings-api-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const local = path.join(base, 'local'), global = path.join(base, 'global');
  fs.mkdirSync(local); fs.mkdirSync(global);
  const codingAgent = await import('@earendil-works/pi-coding-agent');
  let actor = 'admin';
  let guestMode = true;
  const load = Module._load;
  Module._load = function(specifier, ...args) {
    if (specifier === '@earendil-works/pi-coding-agent') return codingAgent;
    if (specifier === '@/infrastructure/auth/user-settings.server') return { getUserSettings: () => ({ guestMode }) };
    if (specifier === '@/bootstrap/users.server') return {
      getUserAuth() {
        assert.equal(guestMode, true, 'trusted admin must not initialize authentication');
        return { authenticate: () => actor ? { user: { name: actor } } : null };
      },
    };
    return load.call(this, specifier, ...args);
  };
  const routePath = require.resolve('../src/app/api/settings/models/route.ts');
  const servicePath = require.resolve('../src/application/model-settings-service.ts');
  const actorPath = require.resolve('../src/application/user-actor.ts');
  delete require.cache[actorPath];
  let route, loadModelConfiguration;
  try {
    ({ loadModelConfiguration } = require('../src/infrastructure/pi/model-config.server.ts'));
    const service = require(servicePath);
    const configuredService = service.createModelSettingsService(local, global);
    const current = Module._load;
    Module._load = function(specifier, ...args) {
      if (specifier === '@/application/model-settings-service') return { createModelSettingsService: () => configuredService };
      return current.call(this, specifier, ...args);
    };
    delete require.cache[routePath];
    route = require(routePath);
  } finally { Module._load = load; delete require.cache[routePath]; delete require.cache[actorPath]; }
  const url = 'http://localhost/api/settings/models';
  return {
    local, global, loadModelConfiguration, actor(value) { actor = value; },
    guestMode(value) { guestMode = value; },
    write(directory, file, value) { fs.writeFileSync(path.join(directory, file), JSON.stringify(value)); },
    read(directory, file) { return JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')); },
    async get(status = 200) {
      const response = await route.GET(new Request(url));
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body.error));
      if (status === 200) assert.equal(response.headers.get('etag'), body.data.revision);
      return body.data ?? body.error;
    },
    async patch(body, revision, status = 200, origin = 'http://localhost') {
      const headers = { 'content-type': 'application/json', origin };
      if (revision) headers['if-match'] = revision;
      const response = await route.PATCH(new Request(url, { method: 'PATCH', headers, body: JSON.stringify(body) }));
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result.error));
      return result.data ?? result.error;
    },
  };
}
const provider = { api: 'openai-completions', baseUrl: 'http://localhost:1/v1', apiKey: 'fixture-key', headers: { 'X-Key': 'fixture-header' }, models: [{ id: 'first', contextWindow: 64000, samplingParams: { temperature: 0.1 } }] };
const defaults = (modelId, enabledModels = ['test/*']) => ({ operation: 'defaults', provider: modelId === null ? null : 'test', modelId, enabledModels });

test('settings API selects one directory, saves there, and Pi reloads the same files', async t => {
  const f = await fixture(t);
  assert.equal((await f.get()).source, 'native');
  f.write(f.global, 'models.json', { providers: { test: provider } });
  f.write(f.global, 'settings.json', { defaultProvider: 'test', defaultModel: 'first', hasGuest: true, unrelated: { mode: 1 } });
  let view = await f.get();
  assert.equal(view.source, 'global');
  assert.equal(view.providers[0].hasApiKey, true);
  assert.doesNotMatch(JSON.stringify(view), /fixture-key|fixture-header/);
  view = await f.patch(defaults('first'), view.revision);
  assert.deepEqual(f.read(f.global, 'settings.json').unrelated, { mode: 1 });
  assert.equal(f.read(f.global, 'settings.json').hasGuest, true);
  assert.equal(fs.readdirSync(f.local).length, 0);
  f.write(f.local, 'models.json', { providers: { test: provider } });
  view = await f.get();
  assert.equal(view.source, 'local');
  assert.equal(view.defaults, null);
  const { loadUserSettings } = require('../src/infrastructure/auth/user-settings.server.ts');
  assert.equal(loadUserSettings(f.local, f.global).guestMode, false);
  view = await f.patch(defaults('first'), view.revision);
  assert.equal(f.read(f.local, 'settings.json').hasGuest, undefined);
  const config = await f.loadModelConfiguration(f.local, f.global);
  assert.deepEqual(config.defaults, { provider: 'test', modelId: 'first' });
  assert.equal(config.runtime.getModel('test', 'first').contextWindow, 64000);
  fs.unlinkSync(path.join(f.local, 'models.json'));
  assert.equal((await f.get()).providers.length, 0);
  fs.writeFileSync(path.join(f.local, 'models.json'), '{invalid');
  assert.equal((await f.get(503)).code, 'MODEL_CONFIGURATION_ERROR');
});

test('settings API accepts same-origin configuration changes without login when guest mode is disabled', async t => {
  const f = await fixture(t);
  f.guestMode(false);
  f.actor(null);
  f.write(f.local, 'models.json', { providers: { test: provider } });
  const view = await f.get();
  await f.patch(defaults('first'), view.revision, 403, 'http://foreign');
  const saved = await f.patch(defaults('first'), view.revision);
  assert.deepEqual(saved.defaults, { provider: 'test', modelId: 'first' });
  assert.equal(f.read(f.local, 'settings.json').defaultModel, 'first');
});

test('settings API enforces admin, same origin and revision and preserves untouched Pi fields', async t => {
  const f = await fixture(t);
  f.write(f.local, 'models.json', { providers: { test: provider } });
  let view = await f.get();
  const original = view.revision;
  f.actor(null); await f.get(401);
  f.actor('guest'); await f.get(403); await f.patch(defaults('first'), view.revision, 403);
  f.actor('admin'); await f.patch(defaults('first'), view.revision, 403, 'http://foreign');
  await f.patch(defaults('first'), null, 428);
  await f.patch(defaults('first', ['no-such-provider/*']), view.revision, 422);
  await f.patch({ operation: 'provider', id: 'test', apiKey: '!do-not-run' }, view.revision, 400);
  await f.patch({ operation: 'model', provider: 'test', id: 'first', maxTokens: -1 }, view.revision, 400);
  assert.equal((await f.get()).revision, original);
  view = await f.patch({ operation: 'provider', id: 'extra', api: 'openai-completions', baseUrl: 'http://localhost:1/v1', apiKey: '$EXTRA_API_KEY' }, view.revision);
  assert.equal(f.read(f.local, 'models.json').providers.extra.apiKey, '$EXTRA_API_KEY');
  await f.patch({ operation: 'model', provider: 'test', id: 'second', api: 'openai-completions' }, view.revision, 400);
  await f.patch({ operation: 'model', provider: 'test', id: 'second', baseUrl: provider.baseUrl }, view.revision, 400);
  view = await f.patch({ operation: 'model', provider: 'test', id: 'second', contextWindow: 32000, maxTokens: 1000 }, view.revision);
  const storedModel = f.read(f.local, 'models.json').providers.test.models.find(model => model.id === 'second');
  assert.equal(storedModel.api, undefined);
  assert.equal(storedModel.baseUrl, undefined);
  const resolvedModel = (await f.loadModelConfiguration(f.local, f.global)).runtime.getModel('test', 'second');
  assert.equal(resolvedModel.api, provider.api);
  assert.equal(resolvedModel.baseUrl, provider.baseUrl);
  view = await f.patch(defaults('first', ['test/first']), view.revision);
  assert.deepEqual(view.models.map(model => model.modelId), ['first']);
  assert.deepEqual((await f.get()).models, view.models);
  view = await f.patch(defaults('first'), view.revision);
  view = await f.patch({ operation: 'model', provider: 'test', id: 'first', name: 'Renamed display' }, view.revision);
  assert.deepEqual(f.read(f.local, 'models.json').providers.test.headers, provider.headers);
  assert.deepEqual(f.read(f.local, 'models.json').providers.test.models[0].samplingParams, { temperature: 0.1 });
  await f.patch(defaults('first'), original, 409);
  view = await f.patch(defaults('second'), view.revision);
  await f.patch({ operation: 'delete-model', provider: 'test', id: 'second' }, view.revision, 422);
  view = await f.patch(defaults('first'), view.revision);
  view = await f.patch({ operation: 'delete-model', provider: 'test', id: 'second' }, view.revision);
  assert.deepEqual(view.providers.find(provider => provider.id === 'test').models.map(model => model.id), ['first']);
  const concurrent = await Promise.allSettled([
    f.patch({ operation: 'model', provider: 'test', id: 'first', name: 'Editor A' }, view.revision),
    f.patch({ operation: 'model', provider: 'test', id: 'first', name: 'Editor B' }, view.revision),
  ]);
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(concurrent.find(result => result.status === 'rejected').reason.message, /VERSION_CONFLICT/);
  assert.equal(fs.readdirSync(f.local).some(name => name.startsWith('.model-settings-')), false);
});

test('settings API deletes a supplier and all of its custom models in one change', async t => {
  const f = await fixture(t);
  f.write(f.local, 'models.json', { providers: {
    test: { ...provider, models: [...provider.models, { id: 'second' }] },
    other: { ...provider, models: [{ id: 'other-model' }] },
  } });
  let view = await f.get();
  view = await f.patch(defaults('first'), view.revision);
  const settings = f.read(f.local, 'settings.json');
  const models = f.read(f.local, 'models.json');
  const remove = { operation: 'delete-provider', id: 'test' };
  await f.patch(remove, view.revision, 422);
  assert.deepEqual(f.read(f.local, 'models.json'), models);
  view = await f.patch({ operation: 'defaults', provider: 'other', modelId: 'other-model', enabledModels: settings.enabledModels.concat('other/*') }, view.revision);
  const beforeDelete = f.read(f.local, 'settings.json');
  view = await f.patch(remove, view.revision);
  assert.deepEqual(f.read(f.local, 'models.json'), { providers: { other: models.providers.other } });
  assert.deepEqual(f.read(f.local, 'settings.json'), beforeDelete);
  assert.deepEqual(view.providers.map(item => item.id), ['other']);
  assert.deepEqual(view.models.map(item => item.modelId), ['other-model']);
  await f.patch(remove, view.revision, 404);
});


test('settings model API persists image input capability, preserves it on unrelated edits and validates changes', async t => {
  const f = await fixture(t);
  f.write(f.local, 'models.json', { providers: { test: provider } });
  let view = await f.get();
  const patch = input => ({ operation: 'model', provider: 'test', id: 'vision', input });
  view = await f.patch(patch(['text', 'image']), view.revision);
  assert.deepEqual(view.providers[0].models.find(model => model.id === 'vision').input, ['text', 'image']);
  let config = await f.loadModelConfiguration(f.local, f.global);
  assert.deepEqual(config.runtime.getModel('test', 'vision').input, ['text', 'image']);
  view = await f.patch({ operation: 'model', provider: 'test', id: 'vision', name: 'Renamed' }, view.revision);
  assert.deepEqual(f.read(f.local, 'models.json').providers.test.models.find(model => model.id === 'vision').input, ['text', 'image']);
  for (const input of [[], ['audio'], ['text', 'text'], 'image', true]) await f.patch(patch(input), view.revision, 400);
  assert.equal((await f.get()).revision, view.revision);
  view = await f.patch(patch(['text']), view.revision);
  config = await f.loadModelConfiguration(f.local, f.global);
  assert.deepEqual(config.runtime.getModel('test', 'vision').input, ['text']);
  view = await f.patch(patch(null), view.revision);
  assert.equal(view.providers[0].models.find(model => model.id === 'vision').input, undefined);
  assert.equal(Object.hasOwn(f.read(f.local, 'models.json').providers.test.models.find(model => model.id === 'vision'), 'input'), false);
  assert.deepEqual(f.read(f.local, 'models.json').providers.test.models[0], provider.models[0]);
  assert.deepEqual(f.read(f.local, 'models.json').providers.test.headers, provider.headers);
});

test('settings model API persists optional output verbosity only for Responses protocols', async t => {
  const f = await fixture(t);
  const samplingParams = { temperature: 0.1, text: { format: { type: 'text' } } };
  f.write(f.local, 'models.json', { providers: { test: { ...provider, api: 'openai-responses', models: [
    { id: 'first', samplingParams }, { id: 'chat', api: 'openai-completions' }, { id: 'azure', api: 'azure-openai-responses' },
  ] } } });
  const stored = id => f.read(f.local, 'models.json').providers.test.models.find(model => model.id === id);
  const patch = (id, verbosity) => ({ operation: 'model', provider: 'test', id, verbosity });
  let view = await f.get();
  assert.equal(view.providers[0].models[0].api, 'openai-responses');
  assert.equal(Object.hasOwn(view.providers[0].models[0], 'verbosity'), false);
  assert.deepEqual(stored('first').samplingParams, samplingParams);
  await f.patch(patch('first', 'default'), view.revision, 400);
  await f.patch(patch('chat', 'medium'), view.revision, 400);
  assert.equal((await f.get()).revision, view.revision);
  view = await f.patch(patch('first', 'medium'), view.revision);
  assert.equal(view.providers[0].models[0].verbosity, 'medium');
  const config = await f.loadModelConfiguration(f.local, f.global);
  assert.deepEqual(config.runtime.getModel('test', 'first').samplingParams, { ...samplingParams, text: { ...samplingParams.text, verbosity: 'medium' } });
  view = await f.patch({ operation: 'model', provider: 'test', id: 'first', name: 'Renamed' }, view.revision);
  assert.equal(stored('first').samplingParams.text.verbosity, 'medium');
  const changeProtocol = { operation: 'provider', id: 'test', api: 'openai-completions' };
  await f.patch(changeProtocol, view.revision, 400);
  assert.equal((await f.get()).revision, view.revision);
  view = await f.patch(patch('first', null), view.revision);
  assert.equal(Object.hasOwn(view.providers[0].models[0], 'verbosity'), false);
  assert.deepEqual(stored('first').samplingParams, samplingParams);
  view = await f.patch(changeProtocol, view.revision);
  view = await f.patch(patch('azure', 'high'), view.revision);
  view = await f.patch(patch('azure', null), view.revision);
  assert.equal(Object.hasOwn(stored('azure'), 'samplingParams'), false);
});


test('settings API saves and protects a separate default image model', async t => {
  const f = await fixture(t);
  f.write(f.local, 'models.json', { providers: {
    test: provider,
    images: { ...provider, api: 'openai-images-v1', models: [{ id: 'image-one' }, { id: 'chat-override', api: 'openai-responses' }] },
    mixed: { ...provider, models: [{ id: 'image-override', api: 'google-generate-content-v1' }] },
  } });
  f.write(f.local, 'settings.json', { hasGuest: true, enabledModels: ['test/*'] });
  const imageDefault = { provider: 'images', modelId: 'image-one' };
  let view = await f.get();
  assert.equal(view.imageDefault, null);
  assert.deepEqual(view.imageModels.map(({ provider, modelId }) => ({ provider, modelId })), [
    imageDefault, { provider: 'mixed', modelId: 'image-override' },
  ]);
  assert.deepEqual(view.models.map(model => model.modelId), ['first']);

  const initialRevision = view.revision;
  await f.patch({ ...defaults('first'), imageDefault: { provider: 'test', modelId: 'first' } }, view.revision, 422);
  await f.patch({ ...defaults('first'), imageDefault: { provider: 'images' } }, view.revision, 400);
  assert.equal((await f.get()).revision, initialRevision);
  view = await f.patch({ ...defaults('first'), imageDefault }, view.revision);
  assert.deepEqual(view.imageDefault, imageDefault);
  const configuration = await f.loadModelConfiguration(f.local, f.global);
  assert.deepEqual(configuration.imageDefault, imageDefault);
  assert.deepEqual(configuration.defaults, { provider: 'test', modelId: 'first' });
  assert.equal(f.read(f.local, 'settings.json').defaultImageProvider, 'images');
  assert.equal(f.read(f.local, 'settings.json').defaultImageModel, 'image-one');
  assert.equal(f.read(f.local, 'settings.json').hasGuest, true);
  await f.patch({ ...defaults('first'), imageDefault: null }, initialRevision, 409);

  await f.patch({ operation: 'delete-model', provider: 'images', id: 'image-one' }, view.revision, 422);
  await f.patch({ operation: 'delete-provider', id: 'images' }, view.revision, 422);
  await f.patch({ operation: 'provider', id: 'images', api: 'openai-responses' }, view.revision, 422);
  assert.equal((await f.get()).revision, view.revision);
  view = await f.patch(defaults('first', []), view.revision);
  assert.deepEqual(view.imageDefault, imageDefault);
  assert.ok(!view.models.some(model => model.modelId === 'image-one' || model.modelId === 'image-override'));

  view = await f.patch({ ...defaults('first'), imageDefault: null }, view.revision);
  assert.equal(view.imageDefault, null);
  const settings = f.read(f.local, 'settings.json');
  assert.equal(Object.hasOwn(settings, 'defaultImageProvider'), false);
  assert.equal(Object.hasOwn(settings, 'defaultImageModel'), false);
  await f.patch({ operation: 'delete-provider', id: 'images' }, view.revision);
});
