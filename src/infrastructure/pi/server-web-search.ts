import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { ModelSearchEvent } from '@/domain/models';
import { DomainError } from '@/domain/errors';

export function assertServerWebSearch(model: { api: string } | undefined) {
  if (!model || !['openai-responses','google-generative-ai','google-vertex'].includes(model.api)) throw new DomainError('WEB_SEARCH_UNSUPPORTED', '当前模型协议不支持内置搜索，请使用OpenAI Responses或Google原生协议，或明确选择工具搜索', 422, true);
}

// Enable provider-native search only; Pi owns assistant persistence.
// Do not copy provider search events into application custom entries.
// One instance per handle; enabled only for the duration of a user prompt.
export function createServerWebSearchScope() {
  let enabled = false;
  let report: ((event: ModelSearchEvent) => void) | undefined;
  return {
    begin(value: boolean, emit?: (event: ModelSearchEvent) => void) { enabled = value; report = emit; },
    end() { enabled = false; report = undefined; },
    extension(pi: ExtensionAPI) {
      pi.on('provider_stream_event', event => {
        if (!enabled || !report) return;
        const data = event.data as { type?: string; item?: { type?: string }; candidates?: Array<{ groundingMetadata?: unknown }> } | null;
        const relevant = event.api === 'openai-responses'
          ? data?.type?.startsWith('response.web_search_call.') || (['response.output_item.added', 'response.output_item.done'].includes(data?.type ?? '') && data?.item?.type === 'web_search_call')
          : (event.api === 'google-generative-ai' || event.api === 'google-vertex') && data?.candidates?.some(candidate => Object.hasOwn(candidate, 'groundingMetadata'));
        if (relevant) report({ type: 'model_search', api: event.api, provider: event.provider, model: event.model, data: JSON.parse(JSON.stringify(event.data)), receivedAt: new Date().toISOString() });
      });
      pi.on('before_provider_request', (event, ctx) => {
        if (!enabled) return;
        assertServerWebSearch(ctx.model);
        const payload = event.payload as Record<string, unknown> & { tools?: Array<{ type: string }>;config?:Record<string,unknown>&{tools?:Array<Record<string,unknown>>} };
        if(ctx.model?.api==='google-generative-ai'||ctx.model?.api==='google-vertex'){
          const config=payload.config??{},tools=config.tools??[];
          return {...payload,config:{...config,tools:tools.some(tool=>Object.hasOwn(tool,'googleSearch')||Object.hasOwn(tool,'google_search'))?tools:[...tools,{googleSearch:{}}]}};
        }
        const tools = payload.tools ?? [];
        const user_location = { type: 'approximate', country: 'CN', timezone: 'Asia/Shanghai' };
        return { ...payload, tools: tools.some(tool => tool.type === 'web_search')
          ? tools.map(tool => tool.type === 'web_search' ? { ...tool, user_location } : tool)
          : [...tools, { type: 'web_search', user_location }] };
      });
    },
  };
}
