export type FileBlock =
  | { type: 'paragraph' | 'code'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'table'; rows: string[][] };

export type FileLinkTarget = { type: 'directory'; path: string } | { type: 'file'; preview: FilePreview };
export type FilePreview = {
  path: string;
  content: string;
  size: number | null;
  format?: 'text' | 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'image' | 'binary';
  blocks?: FileBlock[];
  notice?: string;
};
export type FileDownload = { name: string; bytes: Uint8Array } | { name: string; stream: ReadableStream<Uint8Array>; size: number };
export const MAX_DOWNLOAD_BYTES = 50_000_000;
