import { ModelRuntime, getAgentDir, resolveModelScopeWithDiagnostics } from '@earendil-works/pi-coding-agent';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { isImageProtocol } from '@/domain/model-settings';

import { applicationConfigRoot } from '../application-config-root';
export { applicationConfigRoot } from '../application-config-root';
import { configurationSnapshot } from './configuration-files.server';
export { selectConfiguration, type ConfigurationSource } from './configuration-files.server';
function configurationError(): never {
  throw new DomainError('MODEL_CONFIGURATION_ERROR', 'Pi 模型或默认设置配置无效，请检查启动目录中的配置文件', 503, true);
}
export async function loadModelConfiguration(root = applicationConfigRoot, agentDir?: string) {
  const snapshot = configurationSnapshot(root, agentDir);
  const result = await parseModelConfiguration(snapshot, agentDir);
  const current = configurationSnapshot(root, agentDir);
  if (current.directory !== snapshot.directory || current.source !== snapshot.source || current.models.text !== snapshot.models.text || current.settings.text !== snapshot.settings.text) configurationError();
  return result;
}
export async function parseModelConfiguration({ models, settings }: ReturnType<typeof configurationSnapshot>, authDirectory = getAgentDir()) {
  for (const key of ['defaultProvider', 'defaultModel']) {
    if (settings.value[key] !== undefined && (typeof settings.value[key] !== 'string' || !String(settings.value[key]).trim())) configurationError();
  }
  const patterns=settings.value.enabledModels;
  if(patterns!==undefined&&(!Array.isArray(patterns)||patterns.some(value=>typeof value!=='string'||!value.trim())))configurationError();
  let runtime: ModelRuntime;
  try {
    runtime = await ModelRuntime.create({ modelsPath: models.path, authPath: path.join(authDirectory, 'auth.json'), allowModelNetwork: false, refreshOnCreate: false });
    if (runtime.getError()) configurationError();
  } catch { return configurationError(); }
  const defaults = typeof settings.value.defaultProvider === 'string' && typeof settings.value.defaultModel === 'string'
    ? { provider: settings.value.defaultProvider, modelId: settings.value.defaultModel } : null;
  const { defaultImageProvider, defaultImageModel } = settings.value;
  const imageDefault = typeof defaultImageProvider === 'string' && defaultImageProvider.trim()
    && typeof defaultImageModel === 'string' && defaultImageModel.trim()
    ? { provider: defaultImageProvider, modelId: defaultImageModel } : null;
  const imageModels = runtime.getModels().filter(model => isImageProtocol(model.api));
  // Resolve Pi scope patterns against the catalog so enabled models without auth
  // remain visible as unavailable choices. Authentication is checked separately.
  const catalogRuntime = new Proxy(runtime, {
    get(target, property) {
      if (property === 'getAvailable') return async () => target.getModels();
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const permittedModels = Array.isArray(patterns) && patterns.length
    ? (await resolveModelScopeWithDiagnostics(patterns, catalogRuntime)).scopedModels.map(item => item.model)
    : runtime.getModels();
  const sessionNetwork = {
    httpProxy: settings.source === 'global' ? settings.value.httpProxy : undefined,
    httpIdleTimeoutMs: settings.value.httpIdleTimeoutMs,
    retry: settings.value.retry,
  };
  return { runtime, defaults, imageDefault, imageModels, sessionNetwork, models: permittedModels.filter(model => !isImageProtocol(model.api)), configuration: { models: models.source, settings: settings.source } };
}
export async function resolveConfiguredModel(configuration: Awaited<ReturnType<typeof loadModelConfiguration>>, selected?: { provider: string; modelId: string } | null) {
  const identity = selected ?? configuration.defaults;
  if (!identity) configurationError();
  const model = configuration.runtime.getModel(identity.provider, identity.modelId);
  if (!model||(configuration.models&&!configuration.models.some(item=>item.provider===model.provider&&item.id===model.id))) throw Object.assign(new DomainError('MODEL_NOT_FOUND', '所选模型不存在或未在 enabledModels 中启用', 422, true),{noSideEffects:true});
  try {
    const auth = await configuration.runtime.getAuth(model);
    if (!auth || ('ok' in auth && !auth.ok)) throw new Error();
  } catch { throw Object.assign(new DomainError('MODEL_UNAVAILABLE', '所选模型的认证不可用', 409, true),{noSideEffects:true}); }
  return model;
}
export async function resolveSessionModel(configuration:Awaited<ReturnType<typeof loadModelConfiguration>>,selected?:{provider:string;modelId:string}|null) {
  try {
    if (selected || configuration.defaults) return await resolveConfiguredModel(configuration, selected);
  } catch (error) {
    if (!(error instanceof DomainError) || !['MODEL_NOT_FOUND','MODEL_UNAVAILABLE'].includes(error.code)) throw error;
  }
  throw Object.assign(new DomainError('MODEL_UNAVAILABLE',selected ? '会话保存的模型不可用，请检查 enabledModels 和认证配置，或在Session设置中选择可用模型' : '默认模型不可用，请检查默认模型、enabledModels 和认证配置',409,true),{noSideEffects:true});
}
export async function createConfiguredModelRuntime() {
  const configuration = await loadModelConfiguration();
  const model = await resolveConfiguredModel(configuration);
  return { ...configuration, model, knownContextWindow: model.contextWindow > 0 ? model.contextWindow : null };
}
