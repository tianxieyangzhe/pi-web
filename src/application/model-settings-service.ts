import { DomainError } from '@/domain/errors';
import { supportsTextVerbosity, type EditableModel, type ModelSettings } from '@/domain/model-settings';
import { configurationSnapshot } from '@/infrastructure/pi/configuration-files.server';
import { parseModelConfiguration } from '@/infrastructure/pi/model-config.server';
import { configurationConflict, configurationRevision, stageConfiguration } from '@/infrastructure/pi/model-settings-files.server';

function invalid(message: string): never { throw new DomainError('INVALID_INPUT', message, 400, true); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 512 || value.trim() !== value || /[\x00-\x1f]/.test(value)) return invalid('供应商或模型标识无效');
  return value;
}
const string = (value: unknown) => typeof value === 'string' ? value : undefined;
function publicUrl(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return undefined;
    return value;
  } catch { return undefined; }
}
function explicitVerbosity(model: Record<string, unknown>) {
  return record(record(model.samplingParams).text).verbosity;
}
function isVerbosity(value: unknown): value is NonNullable<EditableModel['verbosity']> {
  return value === 'low' || value === 'medium' || value === 'high';
}
function patchVerbosity(model: Record<string, unknown>, value: unknown) {
  if (value !== null && !isVerbosity(value)) invalid('输出详略必须为 low、medium、high 或 null');
  const sampling = { ...record(model.samplingParams) };
  const text = { ...record(sampling.text) };
  if (value === null) {
    if (!Object.hasOwn(text, 'verbosity')) return;
    delete text.verbosity;
  } else text.verbosity = value;
  if (Object.keys(text).length) sampling.text = text;
  else delete sampling.text;
  if (Object.keys(sampling).length) model.samplingParams = sampling;
  else delete model.samplingParams;
}
function displayModel(value: Record<string, unknown>, api?: string): EditableModel {
  const verbosity = explicitVerbosity(value);
  return {
    id: String(value.id), name: string(value.name), api,
    verbosity: supportsTextVerbosity(api) && isVerbosity(verbosity) ? verbosity : undefined,
    contextWindow: typeof value.contextWindow === 'number' ? value.contextWindow : undefined,
    maxTokens: typeof value.maxTokens === 'number' ? value.maxTokens : undefined,
    reasoning: typeof value.reasoning === 'boolean' ? value.reasoning : undefined,
    input: Array.isArray(value.input) ? value.input.filter((item):item is 'text'|'image'=>item==='text'||item==='image') : undefined,
  };
}
function modelsOf(provider: Record<string, unknown>) {
  return Array.isArray(provider.models) ? provider.models.map(record) : [];
}
function textFields(target: Record<string, unknown>, body: Record<string, unknown>) {
  for (const key of ['name', 'api', 'baseUrl']) {
    if (!Object.hasOwn(body, key)) continue;
    const input = body[key];
    if (typeof input !== 'string' || input.length > 4096) invalid(`${key} 必须为文本`);
    if (input.trim()) target[key] = input.trim();
    else delete target[key];
  }
}
function assertKeys(body: Record<string, unknown>, keys: string[]) {
  if (Object.keys(body).some(key => !keys.includes(key) && key !== 'operation')) invalid('包含未知配置项');
}
function patchModels(config: Record<string, unknown>, body: Record<string, unknown>) {
  const providers = record(config.providers);
  if (body.operation === 'delete-provider') {
    assertKeys(body, ['id']);
    const id = identity(body.id);
    if (!Object.hasOwn(providers, id)) throw new DomainError('NOT_FOUND', '供应商不存在', 404, true);
    const remaining = { ...providers };
    delete remaining[id];
    return { ...config, providers: remaining };
  }
  const id = identity(body.operation === 'provider' ? body.id : body.provider);
  const provider = { ...(Object.hasOwn(providers, id) ? record(providers[id]) : {}) };
  if (body.operation === 'provider') {
    assertKeys(body, ['id', 'name', 'api', 'baseUrl', 'apiKey']);
    textFields(provider, body);
    if (Object.hasOwn(body, 'apiKey')) {
      const key = body.apiKey;
      if (typeof key !== 'string' || !key.trim() || key.length > 8192 || key.trimStart().startsWith('!')) invalid('API Key 需要字面值或环境变量引用');
      provider.apiKey = key;
    }
  } else {
    if (!Object.hasOwn(providers, id)) throw new DomainError('NOT_FOUND', '供应商不存在', 404, true);
    const modelId = identity(body.id);
    const models = modelsOf(provider);
    const index = models.findIndex(model => model.id === modelId);
    if (body.operation === 'delete-model') {
      assertKeys(body, ['provider', 'id']);
      if (index < 0) throw new DomainError('NOT_FOUND', '自定义模型不存在', 404, true);
      models.splice(index, 1);
    } else {
      assertKeys(body, ['provider', 'id', 'name', 'contextWindow', 'maxTokens', 'reasoning', 'input', 'verbosity']);
      const model = { ...models[index], id: modelId } as Record<string, unknown>;
      textFields(model, body);
      if (Object.hasOwn(body, 'verbosity')) patchVerbosity(model, body.verbosity);
      for (const key of ['contextWindow', 'maxTokens']) {
        if (!Object.hasOwn(body, key)) continue;
        const value = body[key];
        if (value === null) delete model[key];
        else if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) model[key] = value;
        else invalid(`${key} 必须为正整数`);
      }
      if (Object.hasOwn(body, 'input')) {
        if(body.input===null)delete model.input;
        else if(Array.isArray(body.input)&&body.input.length>0&&body.input.every(item=>item==='text'||item==='image')&&new Set(body.input).size===body.input.length)model.input=[...body.input];
        else invalid('input 必须为非空、不重复的 text/image 数组或 null');
      }
      if (Object.hasOwn(body, 'reasoning')) {
        if (body.reasoning === null) delete model.reasoning;
        else if (typeof body.reasoning === 'boolean') model.reasoning = body.reasoning;
        else invalid('reasoning 必须为布尔值或 null');
      }
      if (index < 0) models.push(model);
      else models[index] = model;
    }
    provider.models = models;
  }
  return { ...config, providers: { ...providers, [id]: provider } };
}
function patchDefaults(config: Record<string, unknown>, body: Record<string, unknown>) {
  assertKeys(body, ['provider', 'modelId', 'enabledModels', 'imageDefault']);
  const patterns = body.enabledModels;
  if (!Array.isArray(patterns) || patterns.length > 512 || patterns.some(item => typeof item !== 'string' || !item.trim() || item.length > 512)) invalid('启用模型范围需要有效的 Pi 模型匹配规则');
  const settings = { ...config, enabledModels: patterns } as Record<string, unknown>;
  if (body.provider === null && body.modelId === null) {
    delete settings.defaultProvider;
    delete settings.defaultModel;
  } else {
    settings.defaultProvider = identity(body.provider);
    settings.defaultModel = identity(body.modelId);
  }
  if (Object.hasOwn(body, 'imageDefault')) {
    if (body.imageDefault === null) {
      delete settings.defaultImageProvider;
      delete settings.defaultImageModel;
    } else {
      const image = record(body.imageDefault);
      if (Object.keys(image).some(key => key !== 'provider' && key !== 'modelId')) invalid('包含未知图片模型配置项');
      settings.defaultImageProvider = identity(image.provider);
      settings.defaultImageModel = identity(image.modelId);
    }
  }
  return settings;
}

type Snapshot = ReturnType<typeof configurationSnapshot>;
type Parsed = Awaited<ReturnType<typeof parseModelConfiguration>>;
function defaultEnabled({ defaults, models }: Parsed) {
  return !!defaults && models.some(model => model.provider === defaults.provider && model.id === defaults.modelId);
}
function imageDefaultAvailable({ imageDefault, imageModels }: Parsed) {
  return !!imageDefault && imageModels.some(model => model.provider === imageDefault.provider && model.id === imageDefault.modelId);
}
function view(snapshot: Snapshot, parsed: Parsed): ModelSettings {
  return {
    revision: configurationRevision(snapshot), source: snapshot.source, defaults: parsed.defaults,
    imageDefault: parsed.imageDefault,
    imageModels: parsed.imageModels.map(model => ({ provider: model.provider, modelId: model.id, name: model.name })),
    enabledModels: (snapshot.settings.value.enabledModels ?? []) as string[],
    providers: Object.entries(record(snapshot.models.value.providers)).map(([id, value]) => {
      const provider = record(value);
      return { id, name: string(provider.name), api: string(provider.api), baseUrl: publicUrl(provider.baseUrl), hasApiKey: typeof provider.apiKey === 'string', models: modelsOf(provider).map(model => displayModel(model, parsed.runtime.getModel(id, String(model.id))?.api)) };
    }),
    models: parsed.models.map(model => ({
      provider: model.provider, modelId: model.id, name: model.name,
    })),
  };
}

export function createModelSettingsService(root?: string, agentDir?: string) {
  const read = () => configurationSnapshot(root, agentDir);
  return {
    async get() {
      const snapshot = read();
      const parsed = await parseModelConfiguration(snapshot, agentDir);
      if (configurationRevision(read()) !== configurationRevision(snapshot)) configurationConflict();
      return view(snapshot, parsed);
    },
    async update(revision: string | null, body: Record<string, unknown>) {
      if (!revision) throw new DomainError('PRECONDITION_REQUIRED', '缺少 If-Match', 428, true);
      const snapshot = read();
      if (configurationRevision(snapshot) !== revision) configurationConflict();
      const defaults = body.operation === 'defaults';
      if (!defaults && !['provider', 'model', 'delete-model', 'delete-provider'].includes(String(body.operation))) invalid('未知配置操作');
      const file = defaults ? 'settings.json' : 'models.json';
      const value = defaults ? patchDefaults(snapshot.settings.value, body) : patchModels(snapshot.models.value, body);
      const staged = stageConfiguration(snapshot.directory, file, value);
      try {
        const candidate = defaults
          ? { ...snapshot, settings: { ...snapshot.settings, value } }
          : { ...snapshot, models: { ...snapshot.models, path: staged.temporary, value, text: JSON.stringify(value) } };
        const parsed = await parseModelConfiguration(candidate, agentDir);
        if (body.operation === 'model' && isVerbosity(body.verbosity) && !supportsTextVerbosity(parsed.runtime.getModel(String(body.provider), String(body.id))?.api)) {
          invalid('输出详略仅适用于 OpenAI Responses 协议');
        }
        if (body.operation === 'provider' && Object.hasOwn(body, 'api')) {
          const id = String(body.id);
          const incompatible = modelsOf(record(record(value.providers)[id])).filter(model =>
            isVerbosity(explicitVerbosity(model)) && !supportsTextVerbosity(parsed.runtime.getModel(id, String(model.id))?.api));
          if (incompatible.length) {
            const previous = await parseModelConfiguration(snapshot, agentDir);
            if (incompatible.some(model => supportsTextVerbosity(previous.runtime.getModel(id, String(model.id))?.api))) {
              invalid('请先清空受影响模型的输出详略，再切换供应商协议');
            }
          }
        }
        if (parsed.defaults && !defaultEnabled(parsed) && (defaults || defaultEnabled(await parseModelConfiguration(snapshot, agentDir)))) {
          const message = body.operation === 'delete-provider'
            ? '该供应商包含当前默认模型，请先更换或清除默认模型再删除'
            : '默认模型必须是已启用的对话模型';
          throw new DomainError('MODEL_NOT_FOUND', message, 422, true);
        }
        if (parsed.imageDefault && !imageDefaultAvailable(parsed) && (
          defaults ? Object.hasOwn(body, 'imageDefault') : imageDefaultAvailable(await parseModelConfiguration(snapshot, agentDir))
        )) {
          throw new DomainError('MODEL_NOT_FOUND', '默认图片模型不可用，请先更换或清除默认图片模型', 422, true);
        }
        if (configurationRevision(read()) !== revision) configurationConflict();
        staged.commit();
        return view(read(), parsed);
      } finally { staged.discard(); }
    },
  };
}
