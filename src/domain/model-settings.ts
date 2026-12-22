export type ModelIdentity = { provider: string; modelId: string };
export const imageProtocols = ['openai-images-v1', 'google-generate-content-v1'] as const;
export function isImageProtocol(api?: string): boolean {
  return imageProtocols.some(protocol => protocol === api);
}
export function supportsTextVerbosity(api?: string): boolean {
  return api === 'openai-responses' || api === 'azure-openai-responses';
}

export type EditableModel = {
  id: string;
  api?: string;
  verbosity?: 'low' | 'medium' | 'high';
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  input?: ('text' | 'image')[];
};
export type EditableProvider = {
  id: string;
  name?: string;
  api?: string;
  baseUrl?: string;
  hasApiKey: boolean;
  models: EditableModel[];
};
export type ModelSettings = {
  revision: string;
  source: 'local' | 'global' | 'native';
  defaults: ModelIdentity | null;
  imageDefault: ModelIdentity | null;
  imageModels: (ModelIdentity & { name: string })[];
  enabledModels: string[];
  providers: EditableProvider[];
  models: (ModelIdentity & { name: string })[];
};
