import type { BashCommand } from '../guest-bash-plan';
export type Bytes = AsyncIterable<Uint8Array>;
export type BashEntry = { path: string; name: string; directory: boolean; file: boolean; link: boolean; identity: string; size: number };
export interface GuestBashFiles {
  entry(path: string, discovered?: boolean): Promise<BashEntry | null>;
  children(path: string): AsyncIterable<BashEntry>;
  read(path: string): Bytes;
  search(input: Bytes, command: BashCommand, signal: AbortSignal, stderr: (text: string) => void, exit: (code: number) => void): Bytes;
}
