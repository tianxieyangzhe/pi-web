export const imageTools = ['generate_image', 'edit_image'] as const;
export function isImageTool(name: unknown) {
  return name === 'generate_image' || name === 'edit_image';
}
export const imageReferencePattern = '^[a-f0-9]{64}/original\\.(png|jpg|webp|gif)$';
export const imageReference = new RegExp(imageReferencePattern);
export type ConversationImage = { ref: string; name: string; mimeType: string; width: number; height: number; index?: number };
export type ImageToolDetails = {
  kind: 'conversation-image'; size?: string; count: number; startedAt: number;
  stage: 'waiting' | 'saving' | 'done' | 'failed' | 'unknown';
  images?: ConversationImage[]; failures?: { index: number; error: string }[]; error?: string;
};
export function imageToolWaiting(args: unknown, startedAt: number): ImageToolDetails {
  const { size, aspectRatio, n } = (args ?? {}) as Record<string, unknown>;
  const dimensions = typeof size === 'string' && /^[1-9][0-9]{1,4}x[1-9][0-9]{1,4}$/.test(size) ? size : undefined;
  const ratio = typeof aspectRatio === 'string' && /^[1-9][0-9]?:[1-9][0-9]?$/.test(aspectRatio) ? aspectRatio : undefined;
  return {
    kind: 'conversation-image', size: dimensions ?? ratio,
    count: typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10 ? n : 1,
    startedAt, stage: 'waiting',
  };
}
export type ActiveImage = { toolCallId: string; toolName: typeof imageTools[number]; details: ImageToolDetails };
export type ImageActivity = { active: ActiveImage[] };
export type SessionImageReference = { imageRef: string; name: string };

export const sessionImageLabel = '会话原图 ';
export function readSessionImageLabel(text: unknown): SessionImageReference | undefined {
  if (typeof text !== 'string' || !text.startsWith(sessionImageLabel)) return;
  try {
    const value = JSON.parse(text.slice(sessionImageLabel.length));
    if (value && typeof value.name === 'string' && typeof value.imageRef === 'string' && imageReference.test(value.imageRef)) return value;
  } catch { /* A historical text block may resemble a reference label. */ }
}

export function sessionImageUrl(base: string, ref: string) {
  return `${base}/files/download?path=${encodeURIComponent(ref)}`;
}
