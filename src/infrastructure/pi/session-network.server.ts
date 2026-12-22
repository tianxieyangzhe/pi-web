import { SettingsManager, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import { EnvHttpProxyAgent, fetch as undiciFetch } from 'undici';
import { DomainError } from '@/domain/errors';
import type { loadModelConfiguration } from './model-config.server';

type NetworkSettings = Awaited<ReturnType<typeof loadModelConfiguration>>['sessionNetwork'];
type PiSettings = NonNullable<Parameters<typeof SettingsManager.inMemory>[0]>;

// The CLI installs its dispatcher globally. In Next, scope it to this Pi handle instead.
export function createSessionNetwork(settings?: NetworkSettings) {
  const settingsManager = SettingsManager.inMemory({
    retry: settings?.retry as PiSettings['retry'],
    httpIdleTimeoutMs: settings?.httpIdleTimeoutMs as PiSettings['httpIdleTimeoutMs'],
  });
  const timeout = settingsManager.getHttpIdleTimeoutMs();
  const fallback = typeof settings?.httpProxy === 'string' ? settings.httpProxy.trim() || undefined : undefined;
  let dispatcher: EnvHttpProxyAgent | undefined;
  const fetch: typeof globalThis.fetch = (input, init) => {
    try {
      dispatcher ??= new EnvHttpProxyAgent({
        httpProxy: process.env.http_proxy ?? process.env.HTTP_PROXY ?? fallback,
        httpsProxy: process.env.https_proxy ?? process.env.HTTPS_PROXY ?? fallback,
        allowH2: false,
        bodyTimeout: timeout,
        headersTimeout: timeout,
        connect: { autoSelectFamilyAttemptTimeout: 2000 },
      });
    } catch {
      throw new DomainError('MODEL_CONFIGURATION_ERROR', 'Pi HTTP 代理或超时配置无效', 503, true);
    }
    return undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...init as Parameters<typeof undiciFetch>[1], dispatcher,
    }) as unknown as Promise<Response>;
  };
  return {
    settingsManager,
    fetch,
    stream(runtime: ModelRuntime, ...[model, context, options]: Parameters<ModelRuntime['streamSimple']>) {
      return runtime.streamSimple(model, context, { ...options, fetch: options?.fetch ?? fetch });
    },
    close() { return dispatcher?.close(); },
  };
}
