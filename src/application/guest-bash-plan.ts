import { DocumentToolError } from './ports/documents';

export type BashCommand = { name: string; paths: string[]; flags: Set<string>; patterns: string[]; globs: string[]; count: number; fields: [number, number][]; delimiter: string };
export const bashError = (code: string, message: string): never => { throw new DocumentToolError(code, message); };
const syntax = () => bashError('BASH_SYNTAX_DENIED', '命令包含不支持的语法');
const argument = () => bashError('BASH_ARGUMENT_DENIED', '命令参数或组合不受支持');

// Operators only exist outside quoted/escaped words. No text is passed to a shell.
function lex(text: string): (string[] | '|' | '&&')[] {
  const tokens: (string[] | '|' | '&&')[] = []; let word = '', active = false;
  const push = () => { if (active) tokens.push([word]); word = ''; active = false; };
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\0') syntax();
    if (quote) {
      if (char === quote) quote = '';
      else if (char === '\\' && quote === '"') { if (++i === text.length) syntax(); word += text[i]; }
      else word += char;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; active = true; }
    else if (char === '\\') { if (++i === text.length) syntax(); word += text[i]; active = true; }
    else if (char === ' ' || char === '\t') push();
    else if (char === '|' || char === '&') {
      push();
      if (char === '&' && text[i + 1] === '&') { tokens.push('&&'); i++; }
      else if (char === '|' && text[i + 1] !== '|') tokens.push('|');
      else syntax();
    } else {
      if ('\r\n;<>$`~(){}'.includes(char)) syntax();
      word += char; active = true;
    }
  }
  if (quote) syntax(); push(); return tokens;
}
function integer(value: string, min: number, max: number) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) argument();
  return Number(value);
}
function command(words: string[], piped: boolean): BashCommand {
  const name = words[0];
  if (!['pwd', 'ls', 'rg', 'cat', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut'].includes(name)) bashError('BASH_COMMAND_DENIED', '仅支持受控只读检索命令');
  const result: BashCommand = { name, paths: [], flags: new Set(), patterns: [], globs: [], count: 10, fields: [], delimiter: '\t' };
  let literal = false; const positional: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const value = words[i];
    const next = () => { if (++i >= words.length) argument(); return words[i]; };
    if (!literal && value === '--') { literal = true; continue; }
    if (literal || !value.startsWith('-') || value === '-') { positional.push(value); continue; }
    if (name === 'ls' && /^-[aAl]+$/.test(value) || name === 'wc' && /^-[lwc]+$/.test(value)) { for (const flag of value.slice(1)) result.flags.add(flag); }
    else if (name === 'rg' && ['-n', '-i', '-F', '-l', '-c', '--files', '--hidden'].includes(value)) result.flags.add(value);
    else if (name === 'rg' && value === '-e') result.patterns.push(next());
    else if (name === 'rg' && value === '-g') result.globs.push(next());
    else if (name === 'rg' && ['-m', '--max-count'].includes(value)) { result.count = integer(next(), 1, 10000); result.flags.add('-m'); }
    else if (['head', 'tail'].includes(name) && (value === '-n' || /^-n\d+$/.test(value))) result.count = integer(value === '-n' ? next() : value.slice(2), 0, 10000);
    else if (name === 'sort' && ['-r', '-u'].includes(value) || name === 'uniq' && ['-c', '-d'].includes(value)) result.flags.add(value);
    else if (name === 'cut' && value === '-d') { result.delimiter = next(); if ([...result.delimiter].length !== 1) argument(); }
    else if (name === 'cut' && value === '-f') {
      const list = next().split(','); if (list.length > 128) argument();
      result.fields = list.map(item => { if (!/^\d+(?:-\d+)?$/.test(item)) argument(); const [from, to = from] = item.split('-').map(v => integer(v, 1, 1000000)); if (from > to) argument(); return [from, to]; });
    } else argument();
  }
  if (name === 'rg') {
    if (result.flags.has('--files')) {
      if (result.patterns.length || [...result.flags].some(flag => !['--files', '--hidden'].includes(flag))) argument();
    } else if (!result.patterns.length) { if (!positional.length) argument(); result.patterns.push(positional.shift()!); }
    if (result.flags.has('-l') && result.flags.has('-c')) argument();
    result.paths = positional.length ? positional : piped && !result.flags.has('--files') ? [] : ['.'];
  } else result.paths = positional;
  if (name === 'pwd' && words.length !== 1) argument();
  if (['sort', 'uniq', 'cut'].includes(name) && (positional.length || !piped) || name === 'cut' && !result.fields.length) argument();
  if (['cat', 'head', 'tail', 'wc'].includes(name) && !positional.length && !piped) bashError('INVALID_INPUT', '命令需要文件或管道输入');
  if (name === 'ls' && !result.paths.length) result.paths = ['.'];
  return result;
}
export function planGuestBash(input: unknown): { command: string; timeout: number; groups: BashCommand[][] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) bashError('INVALID_INPUT', '命令参数无效');
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some(key => !['command', 'timeout'].includes(key)) || typeof body.command !== 'string' || !body.command.trim()) bashError('INVALID_INPUT', '请输入command');
  const text = body.command as string;
  if (Buffer.byteLength(text) > 16384) bashError('LIMIT_EXCEEDED', '命令超过16KiB');
  const timeout = body.timeout ?? 30;
  if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0 || timeout > 120) bashError('INVALID_INPUT', 'timeout必须大于0且不超过120秒');
  const groups: BashCommand[][] = [[]]; let words: string[] = [];
  const finish = () => { if (!words.length) syntax(); const group = groups.at(-1)!; group.push(command(words, group.length > 0)); words = []; };
  for (const token of lex(text)) {
    if (Array.isArray(token)) words.push(token[0]);
    else { finish(); if (token === '&&') groups.push([]); }
  }
  finish();
  if (groups.length > 8 || groups.some(group => group.length > 8) || groups.reduce((n, group) => n + group.length, 0) > 32) bashError('LIMIT_EXCEEDED', '组合阶段过多');
  return { command: text, timeout: timeout as number, groups };
}
