import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { FormData as UndiciFormData } from 'undici';
import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { imageReference, imageReferencePattern, imageTools, imageToolWaiting, type ActiveImage, type ImageToolDetails } from '@/domain/conversation-images';
import { readableSessionFile, sessionFileDirectory, storeSessionFile } from '@/infrastructure/references/session-files.server';
import type { loadModelConfiguration } from './model-config.server';

type Configuration = Awaited<ReturnType<typeof loadModelConfiguration>>;
const opt = Type.Optional;
const choice = (values: string[], description: string) => opt(Type.Union(values.map(value => Type.Literal(value)), { description }));
const prompt = Type.String({ minLength: 1, maxLength: 32000, pattern: '\\S', description: '从对话提取的完整创作要求。改图时写明要修改的区域、目标效果和需要保留的内容。' });
const reference = Type.String({ pattern: imageReferencePattern });
const common = { prompt };
const openAI = {
  size: opt(Type.String({ pattern: '^(auto|[1-9][0-9]{1,4}x[1-9][0-9]{1,4})$', description: '输出尺寸，例如 1536x1024。可用尺寸取决于图片模型。' })),
  quality: choice(['auto', 'low', 'medium', 'high'], '生成质量'),
  moderation: choice(['auto', 'low'], '供应商支持时使用的内容审核强度'),
  background: choice(['auto', 'transparent', 'opaque'], '背景透明度'),
  n: opt(Type.Integer({ minimum: 1, maximum: 10, description: '生成张数' })),
  output_format: choice(['png', 'jpeg', 'webp'], '输出文件格式'),
  output_compression: opt(Type.Integer({ minimum: 0, maximum: 100, description: '压缩质量。仅显式选择 output_format 为 jpeg 或 webp 时可填写。PNG 或省略格式时请省略此参数。' })),
};
const google = {
  aspectRatio: choice(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], '宽高比'),
  imageSize: choice(['1K', '2K', '4K'], '图像分辨率，按模型能力填写'),
};
const formats: Record<string, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' };
const maxFileBytes = 25 * 1024 * 1024;
const maxInputBytes = 50 * 1024 * 1024;
const maxDecodedPixels = 32_000_000;

async function validateImage(source: string | Buffer) {
  const decoder = sharp(source, { animated: true, failOn: 'warning', limitInputPixels: maxDecodedPixels });
  const { format, width, height, pageHeight } = await decoder.metadata();
  if (!format || !Object.hasOwn(formats, format) || !width || !height || width * height > maxDecodedPixels) {
    throw new Error('图片格式或像素数不受支持');
  }
  // metadata() only reads the header. A raw decode also verifies pixel data and animation frames.
  await decoder.raw().toBuffer();
  return { format, width, height: pageHeight ?? height };
}

export type ImageDispatchState = { sent: Set<string>; unconfirmed: boolean };

function operationParameters(properties: Record<string, TSchema>, configured: unknown) {
  if (configured === undefined) return properties;
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw new Error('图片模型能力配置无效');
  const selected: Record<string, TSchema> = {};
  for (const [key, rule] of Object.entries(configured)) {
    if (!Object.hasOwn(properties, key)) throw new Error(`图片模型能力包含未知参数 ${key}`);
    const base = properties[key] as TSchema & { description?: string; type?: string; minimum?: number; maximum?: number };
    if (rule === true) { selected[key] = base; continue; }
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error(`图片模型能力规则无效：${key}`);
    const { values, minimum, maximum } = rule;
    if (Object.keys(rule).length === 1 && Array.isArray(values) && values.length && values.length <= 100 && values.every(value => typeof value === 'string' && Value.Check(base, value))) {
      selected[key] = choice([...new Set<string>(values)], base.description ?? key);
    } else if (base.type === 'integer' && base.minimum !== undefined && base.maximum !== undefined && Object.keys(rule).every(field => field === 'minimum' || field === 'maximum')) {
      const low = minimum ?? base.minimum, high = maximum ?? base.maximum;
      if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high) || low < base.minimum || high > base.maximum || low > high) throw new Error(`图片模型能力范围无效：${key}`);
      selected[key] = opt(Type.Integer({ minimum: low, maximum: high, description: base.description }));
    } else throw new Error(`图片模型能力规则无效：${key}`);
  }
  return selected;
}

export function imageModelFor(configuration: Configuration) {
  const selected = configuration.imageDefault;
  return selected && configuration.imageModels?.find(item => item.provider === selected.provider && item.id === selected.modelId);
}

class CorrectableImageArguments extends Error {}

const editInstructions = [
  '用户要求修改已有图片时使用。先从当前对话提取编辑目标、修改区域和应保留的内容，整理成 prompt。',
  '再确定要改的原图，从当前分支的「本轮图片工具引用」「会话原图」或成功图片结果中逐字复制引用到 imageRefs。单张原图明确时直接使用。禁止猜测引用、改写扩展名或用路径代替。',
  '普通局部编辑把区域写入 prompt，JPEG 原图可直接使用。',
  '已有足够信息时在本轮直接调用，无需请用户确认。只有缺少原图或编辑目标存在实质歧义时才提问。选填参数仅在用户要求或任务确实需要时填写。',
  '用户要求重绘，或已知当前模型或接口不支持所需编辑且用户允许重绘时，直接走 generate_image。可在发单前纠正的参数错误先修正。供应商结果未确认时，本轮禁止改用生图重发。',
].join(' ');

const generateInstructions = [
  '用户要求生成新图时使用。先从当前对话提取主体、构图和用户明确要求的约束，整理成完整 prompt。',
  '仅在用户要求或任务确实需要时填写尺寸、格式、张数等选项。参数足够时在本轮直接调用。',
  '修改已有图片通常使用 edit_image。用户要求重绘，或确认当前模型或接口不支持所需编辑且用户允许重绘时，用本工具。根据对话和能够看到的原图内容，把原图主要特征、需要保留的细节和修改目标整理成生图 prompt，并说明结果是重绘稿。',
].join(' ');

function result(details: ImageToolDetails, guidance = "请等待用户明确要求再重试。") {
  const text = details.error
    ? `${details.error}。${guidance}${details.images?.length ? ` 已保存图片 ${JSON.stringify(details.images)}` : ''}`
    : details.images ? `已保存图片 ${JSON.stringify(details.images)}` : '';
  return { content: [{ type: 'text' as const, text }], details, ...(details.error && !details.images?.length ? { isError: true } : {}) };
}

export async function resolveImageFile(sessionId: string, root: string | undefined, ref: string) {
  if (!imageReference.test(ref)) throw new Error('图片引用格式无效');
  const scope = sessionFileDirectory(sessionId, root);
  const file = await readableSessionFile(path.join(scope, ref), scope).catch(() => { throw new Error('图片不存在或不属于当前会话'); });
  const { size } = await fs.stat(file);
  if (size > maxFileBytes) throw new Error('参考图片超过容量上限');
  const { format, width, height } = await validateImage(file);
  return { file, format, width, height, size };
}

async function imageInput({ file, format }: Awaited<ReturnType<typeof resolveImageFile>>) {
  return { bytes: await fs.readFile(file), mime: `image/${format}`, extension: formats[format] };
}

async function readProviderImages(response: Response, openAI: boolean) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('供应商未返回图片');
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 128 * 1024 * 1024) { await reader.cancel(); throw new Error('图片响应超过容量上限'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    data?: { b64_json?: string }[];
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
  };
  const data = openAI ? body.data?.map(item => item?.b64_json)
    : body.candidates?.flatMap(item => item.content?.parts?.map(part => part.inlineData?.data) ?? []);
  if (!Array.isArray(data)) throw new Error('供应商未返回可读取的图片');
  return (openAI ? data : data.filter(value => value !== undefined)).slice(0, 10);
}

export function registerConversationImageTools(pi: ExtensionAPI, getConfiguration: () => Configuration, sessionId: string, root: string, fetcher: typeof fetch, dispatchState: () => ImageDispatchState | undefined, progress: (id: string, activity: ActiveImage | null) => void) {
  const model = imageModelFor(getConfiguration());
  const isOpenAI = model?.api === 'openai-images-v1';
  for (const name of imageTools) {
    const edit = name === 'edit_image';
    const properties = model ? isOpenAI ? {
      ...openAI,
      ...(edit ? { maskRef: opt(Type.String({ pattern: imageReferencePattern, description: '只在用户提供独立的同尺寸 PNG 蒙版时填写。普通改图将修改要求写入 prompt，并省略 maskRef。不要把 imageRefs 里的原图用作蒙版。' })), input_fidelity: choice(['low', 'high'], '保留原图细节程度，按模型能力填写') } : {}),
    } : google : {};
    const capabilities = model?.samplingParams?.imageCapabilities as Record<string, unknown> | undefined;
    let capabilityError: string | undefined;
    let parameters: Record<string, TSchema> = {};
    try {
      if (capabilities !== undefined && (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities) || Object.keys(capabilities).some(key => key !== 'generate' && key !== 'edit'))) {
        throw new Error('图片模型能力配置无效');
      }
      const operation = capabilities?.[edit ? 'edit' : 'generate'];
      parameters = operationParameters(properties, operation);
      if (edit && operation === undefined) {
        const { maskRef, ...defaultParameters } = parameters;
        parameters = defaultParameters;
      }
    } catch (cause) {
      capabilityError = cause instanceof Error ? cause.message : '图片模型能力配置无效';
    }
    const schema = Type.Object({ ...common, ...parameters, ...(edit ? {
      imageRefs: Type.Array(reference, { minItems: 1, maxItems: 10, description: '当前会话中真实存在的原图引用，按需要的顺序从当前分支的附件或成功结果逐字复制。' }),
    } : {}) }, { additionalProperties: false });
    pi.registerTool({
      name, label: edit ? '修改图片' : '生成图片', defaultActive: true,
      description: edit
        ? editInstructions + (Object.hasOwn(parameters, 'maskRef') ? ' 只有用户明确提供独立的同尺寸 PNG 蒙版时才填写 maskRef。普通局部编辑请省略 maskRef。' : '')
        : generateInstructions,
      parameters: schema,
      async execute(callId, args, signal, onUpdate) {
        const dispatch = dispatchState();
        let details = imageToolWaiting(args, Date.now());
        let dispatched = false, confirmed = false, publishing = false;
        const images: NonNullable<ImageToolDetails['images']> = [];
        try {
          if (!dispatch) throw new Error('图片工具只能在用户发起的会话回合中运行');
          if (dispatch.unconfirmed) throw new Error('本轮已有图片结果未确认，请由用户发起新回合');
          if (dispatch.sent.has(callId)) throw new Error('该图片工具调用已发出，请核对本轮结果');
          if (capabilityError) throw new Error(capabilityError);
          if (!Value.Check(schema, args)) throw new CorrectableImageArguments(`图片参数无效：${[...Value.Errors(schema, args)].map(error => error.instancePath).join('、')}`);
          if (!model) throw new Error('请在应用设置选择有效的默认图片模型');
          const defaults = Object.fromEntries(Object.entries(model.samplingParams ?? {}).filter(([key]) => key !== 'prompt' && key !== 'imageRefs' && key !== 'maskRef' && Object.hasOwn(schema.properties, key)));
          const effective = { ...defaults, ...args };
          if (!Value.Check(schema, effective)) throw new Error('图片模型默认参数无效');
          const { prompt, imageRefs, maskRef, aspectRatio, imageSize, ...params } = effective as {
            prompt: string; imageRefs?: string[]; maskRef?: string; aspectRatio?: string; imageSize?: string;
            size?: string; n?: number; output_format?: string; output_compression?: number; background?: string;
          };
          details = { ...details, size: params.size ?? aspectRatio, count: params.n ?? 1 };
          if (params.background === 'transparent' && params.output_format === 'jpeg') throw new CorrectableImageArguments('透明背景需要 PNG 或 WebP');
          if (params.output_compression !== undefined && !['jpeg', 'webp'].includes(params.output_format ?? '')) throw new CorrectableImageArguments('设置压缩质量时请选择 JPEG 或 WebP 输出，或省略压缩质量');
          publishing = true;
          progress(callId, { toolCallId: callId, toolName: name, details });
          onUpdate?.(result({ ...details }));
          const auth = (await getConfiguration().runtime.getAuth(model))?.auth;
          if (!auth?.apiKey) throw new Error('默认图片模型认证不可用');
          const originals = [];
          for (const [index, ref] of (imageRefs ?? []).entries()) {
            originals.push(await resolveImageFile(sessionId, root, ref).catch(cause => {
              throw new CorrectableImageArguments(`imageRefs[${index}] 无法读取，请核对当前附件或成功图片结果中的原图引用；缺少原图时请用户补充（${cause instanceof Error ? cause.message : '读取失败'}）`);
            }));
          }
          const maskFile = maskRef && !imageRefs?.includes(maskRef)
            ? await resolveImageFile(sessionId, root, maskRef).catch(cause => {
              throw new CorrectableImageArguments(`maskRef 无法读取。普通局部编辑请省略该字段，把区域写入 prompt；如果用户明确要求使用蒙版，请核对独立蒙版的真实引用（${cause instanceof Error ? cause.message : '读取失败'}）`);
            })
            : undefined;
          if (maskFile && (maskFile.format !== 'png' || maskFile.width !== originals[0]?.width || maskFile.height !== originals[0]?.height)) throw new CorrectableImageArguments('独立蒙版须为 PNG，且尺寸与首张参考图一致；普通改图请省略 maskRef');
          if (originals.reduce((sum, item) => sum + item.size, maskFile?.size ?? 0) > maxInputBytes) throw new Error('参考图片合计超过容量上限');
          const inputs = await Promise.all(originals.map(imageInput));
          const mask = maskFile && await imageInput(maskFile);
          const base = new URL(auth.baseUrl ?? model.baseUrl);
          if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('图片模型接口地址无效');
          const endpoint = base.href.replace(/\/$/, '') + (isOpenAI ? `/images/${edit ? 'edits' : 'generations'}` : `/models/${encodeURIComponent(model.id)}:generateContent`);
          const headers = new Headers();
          for (const [key, value] of Object.entries(auth.headers ?? {})) if (value !== null) headers.set(key, value);
          headers.set(isOpenAI ? 'Authorization' : 'x-goog-api-key', isOpenAI ? `Bearer ${auth.apiKey}` : auth.apiKey);
          let body: string | UndiciFormData;
          if (isOpenAI && edit) {
            const form = new UndiciFormData();
            form.set('model', model.id); form.set('prompt', prompt);
            for (const [key, value] of Object.entries(params)) form.set(key, String(value));
            inputs.forEach((image, i) => form.append('image[]', new Blob([new Uint8Array(image.bytes)], { type: image.mime }), `input-${i}.${image.extension}`));
            if (mask) form.set('mask', new Blob([new Uint8Array(mask.bytes)], { type: mask.mime }), 'mask.png');
            headers.delete('content-type');
            body = form;
          } else {
            headers.set('content-type', 'application/json');
            body = JSON.stringify(isOpenAI ? { model: model.id, prompt, ...params } : {
              contents: [{ role: 'user', parts: [{ text: prompt }, ...inputs.map(image => ({ inlineData: { mimeType: image.mime, data: image.bytes.toString('base64') } }))] }],
              generationConfig: { responseModalities: ['TEXT', 'IMAGE'], ...(aspectRatio || imageSize ? { imageConfig: { aspectRatio, imageSize } } : {}) },
            });
          }
          const timeout = AbortSignal.timeout(300_000);
          const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
          requestSignal.throwIfAborted();
          // Parallel calls can finish preflight after another request becomes unconfirmed.
          if (dispatch.unconfirmed) throw new Error('本轮已有图片结果未确认，请由用户发起新回合');
          if (dispatch.sent.has(callId)) throw new Error('该图片工具调用已发出，请核对本轮结果');
          dispatch.sent.add(callId);
          dispatched = true;
          const response = await fetcher(endpoint, { method: 'POST', headers, body: body as BodyInit, signal: requestSignal, redirect: 'error' });
          if (!response.ok) {
            confirmed = response.status < 500 && response.status !== 408;
            await response.body?.cancel().catch(() => {});
            throw new Error(`图片供应商返回 HTTP ${response.status}`);
          }
          const received = await readProviderImages(response, isOpenAI);
          confirmed = true;
          progress(callId, { toolCallId: callId, toolName: name, details: { ...details, stage: 'saving' } });
          onUpdate?.(result({ ...details, stage: 'saving' }));
          const safeCall = createHash('sha256').update(callId).digest('hex').slice(0, 24);
          const failures: NonNullable<ImageToolDetails['failures']> = [];
          for (let index = 0; index < Math.max(details.count, received.length); index++) {
            try {
              const data = received[index];
              if (typeof data !== 'string' || !data.length) throw new Error('供应商未返回此图片');
              const bytes = Buffer.from(data, 'base64');
              if (bytes.length > maxFileBytes) throw new Error('图片文件超过容量上限');
              if (bytes.toString('base64').replace(/=+$/, '') !== data.replace(/=+$/, '')) throw new Error('供应商返回的图片编码无效');
              const { width, height, format } = await validateImage(bytes).catch(() => { throw new Error('供应商返回的图片无法完整解码或超过像素上限'); });
              const name = `image-${safeCall}-${index + 1}.${formats[format]}`;
              const stored = storeSessionFile(sessionId, name, data, root);
              images.push({ ref: path.relative(sessionFileDirectory(sessionId, root), stored.originalPath).split(path.sep).join('/'), name, mimeType: `image/${format}`, width, height, index });
            } catch (error) {
              failures.push({ index, error: error instanceof Error ? error.message : '无法保存图片' });
            }
          }
          if (failures.length) return result({ ...details, images, failures, stage: 'failed', error: `已保存 ${images.length} 张，${failures.length} 张失败` });
          return result({ ...details, images, stage: 'done' });
        } catch (error) {
          const stage = dispatched && !confirmed ? 'unknown' : 'failed';
          if (stage === 'unknown' && dispatch) dispatch.unconfirmed = true;
          const message = error instanceof Error ? error.message : '图片处理失败';
          const guidance = !dispatched && error instanceof CorrectableImageArguments
            ? '请求尚未发出。有可靠参数时请在本轮修正并继续；缺少必要材料时请用户补充，禁止猜测引用。' : undefined;
          return result({ ...details, images, stage, error: stage === 'unknown' ? `供应商结果未确认（${message}）` : message }, guidance);
        } finally { if (publishing) progress(callId, null); }
      },
    });
  }
}
