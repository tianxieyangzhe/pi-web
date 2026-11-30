import { basename, relative, resolve, matchesGlob } from 'node:path';
import ignore, { type Ignore } from 'ignore';
import { DocumentToolError } from './ports/documents';
import { bashError, planGuestBash, type BashCommand } from './guest-bash-plan';
import type { BashEntry, Bytes, GuestBashFiles } from './ports/guest-bash';

const MAX_BUFFER = 8 * 1024 * 1024, MAX_OUTPUT = 512 * 1024;
const compare = (a: string, b: string) => { const x = [...a], y = [...b]; for (let i = 0; i < Math.min(x.length, y.length); i++) { const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!; if (d) return d; } return x.length - y.length; };
const bytes = (text: string) => Buffer.from(text);
async function collect(input: Bytes, signal: AbortSignal): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of input) { signal.throwIfAborted(); size += chunk.length; if (size > MAX_BUFFER) bashError('LIMIT_EXCEEDED', '阶段缓冲超过8MiB'); chunks.push(Buffer.from(chunk)); }
  return Buffer.concat(chunks);
}
async function* lines(input: Bytes, signal: AbortSignal): AsyncGenerator<string> {
  const decoder = new TextDecoder(); let pending = '';
  for await (const chunk of input) {
    signal.throwIfAborted(); pending += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = pending.indexOf('\n')) >= 0) { if (Buffer.byteLength(pending.slice(0, end + 1)) > MAX_BUFFER) bashError('LIMIT_EXCEEDED', '单行超过8MiB'); yield pending.slice(0, end + 1); pending = pending.slice(end + 1); }
    if (Buffer.byteLength(pending) > MAX_BUFFER) bashError('LIMIT_EXCEEDED', '单行超过8MiB');
  }
  pending += decoder.decode(); if (pending) yield pending;
}
type Stage = { command: string; exitCode: number | null; termination?: 'downstream_closed'; skipped?: boolean };
type Group = { stages: Stage[]; exitCode: number | null; skipped: boolean };

export async function executeGuestBash(input: unknown, cwd: string, createFiles: (signal: AbortSignal) => GuestBashFiles, external?: AbortSignal) {
  const groups: Group[] = []; let stdout = '', stderr = '', finalCode: number | null = null;
  let command = typeof (input as { command?: unknown })?.command === 'string' ? (input as { command: string }).command : '';
  const controller = new AbortController(), signal = controller.signal;
  const files = createFiles(signal);
  const cancel = () => controller.abort(new DocumentToolError('EXECUTION_CANCELLED', '执行已取消'));
  external?.addEventListener('abort', cancel, { once: true }); if (external?.aborted) cancel();
  let timer: ReturnType<typeof setTimeout> | undefined, deadline = Infinity;
  let readBytes = 0, visited = 0;
  const check = () => { if (Date.now() >= deadline && !signal.aborted) controller.abort(new DocumentToolError('EXECUTION_TIMEOUT', '执行超过超时限制')); signal.throwIfAborted(); };
  const appendError = (value: string) => { if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) + Buffer.byteLength(value) > MAX_OUTPUT) bashError('LIMIT_EXCEEDED', '输出超过512KiB'); stderr += value; };
  async function* read(path: string): Bytes {
    let size = 0;
    for await (const chunk of files.read(path)) { check(); size += chunk.length; readBytes += chunk.length; if (size > 50000000 || readBytes > 100000000) bashError('LIMIT_EXCEEDED', '文件读取超过容量上限'); yield chunk; }
  }
  async function* sources(paths: string[]): Bytes { for (const path of paths) yield* read(resolve(cwd, path)); }
  const label = (path: string) => relative(cwd, path) || basename(path);
  type Filter = { base: string; rules: Ignore };
  async function rulesAt(path: string): Promise<Filter> {
    const rules = ignore();
    for (const name of ['.gitignore', '.ignore']) {
      const file = resolve(path, name), entry = await files.entry(file, true);
      if (entry?.file) rules.add((await collect(read(file), signal)).toString('utf8'));
    }
    return { base: path, rules };
  }
  async function* walk(path: string, cmd: BashCommand, filters: Filter[], depth = 0): AsyncGenerator<BashEntry> {
    check(); if (depth > 64 || ++visited > 10000) bashError('LIMIT_EXCEEDED', '遍历超过10000项或64层');
    const entry = await files.entry(path, depth > 0); if (!entry || entry.link) return;
    if (depth > 0) {
      if (!cmd.flags.has('--hidden') && entry.name.startsWith('.')) return;
      if (filters.some(filter => filter.rules.ignores(relative(filter.base, path) + (entry.directory ? '/' : '')))) return;
    }
    if (entry.file) { yield entry; return; }
    if (!entry.directory) return;
    const next = [...filters, await rulesAt(path)];
    for await (const child of files.children(path)) yield* walk(child.path, cmd, next, depth + 1);
  }
  function globAllowed(path: string, globs: string[]) {
    let allowed = !globs.some(glob => !glob.startsWith('!'));
    const rel = label(path);
    for (const glob of globs) {
      const negative = glob.startsWith('!'), pattern = negative ? glob.slice(1) : glob;
      if (matchesGlob(pattern.includes('/') ? rel : basename(path), pattern) || matchesGlob(rel, pattern)) allowed = !negative;
    }
    return allowed;
  }
  async function* execute(cmd: BashCommand, previous: Bytes | undefined, stage: Stage): AsyncGenerator<Uint8Array> {
    check(); const { name, flags } = cmd;
    const incoming = () => cmd.paths.length ? sources(cmd.paths) : previous!;
    if (name === 'pwd') { await files.entry(cwd); yield bytes(cwd + '\n'); }
    else if (name === 'ls') {
      for (const path of cmd.paths) {
        const value = (await files.entry(resolve(cwd, path)))!;
        const entries = value.directory ? files.children(value.path) : (async function* () { yield value; })();
        for await (const entry of entries) {
          check(); if (++visited > 10000) bashError('LIMIT_EXCEEDED', '遍历超过10000项');
          if (entry.name.startsWith('.') && !flags.has('a') && !flags.has('A')) continue;
          yield bytes((flags.has('l') ? `${entry.directory ? 'd' : entry.link ? 'l' : '-'} ${entry.size} ` : '') + entry.name + (entry.directory ? '/' : '') + '\n');
        }
      }
    } else if (name === 'cat') yield* incoming();
    else if (name === 'rg') {
      if (previous && !cmd.paths.length) {
        let code = 1; yield* files.search(previous, cmd, signal, appendError, value => { code = value; }); stage.exitCode = code; return;
      }
      let matched = false, failed = false; const seen = new Set<string>();
      for (const path of cmd.paths) {
        const absolute = resolve(cwd, path);
        const ancestor = absolute.startsWith(cwd + '/') && absolute !== cwd ? [await rulesAt(cwd)] : [];
        for await (const entry of walk(absolute, cmd, ancestor)) {
          if (seen.has(entry.identity) || !globAllowed(entry.path, cmd.globs)) continue; seen.add(entry.identity);
          if (flags.has('--files')) { matched = true; yield bytes(label(entry.path) + '\n'); continue; }
          // A first pass rejects binary files before any result escapes. Both passes
          // retain file identity checks and count toward the read budget.
          let binary = false;
          for await (const chunk of read(entry.path)) { if (chunk.includes(0)) { binary = true; break; } }
          if (binary) continue;
          let code = 1;
          const result = files.search(read(entry.path), cmd, signal, appendError, value => { code = value; });
          for await (const line of lines(result, signal)) {
            if (flags.has('-l')) continue;
            yield bytes(label(entry.path) + ':' + line);
          }
          if (code === 0) { matched = true; if (flags.has('-l')) yield bytes(label(entry.path) + '\n'); }
          if (code === 2) failed = true;
        }
      }
      stage.exitCode = failed ? 2 : matched ? 0 : 1; return;
    } else if (name === 'head') {
      let count = 0; if (cmd.count) for await (const line of lines(incoming(), signal)) { yield bytes(line); if (++count >= cmd.count) break; }
    } else if (name === 'tail') {
      const tail: string[] = []; let size = 0;
      for await (const line of lines(incoming(), signal)) { tail.push(line); size += Buffer.byteLength(line); if (tail.length > cmd.count) size -= Buffer.byteLength(tail.shift()!); if (size > MAX_BUFFER) bashError('LIMIT_EXCEEDED', 'tail缓冲超过8MiB'); }
      yield bytes(tail.join(''));
    } else if (name === 'wc') {
      let chars = 0, words = 0, newlines = 0, inWord = false; const decoder = new TextDecoder();
      for await (const chunk of incoming()) {
        check(); chars += chunk.length;
        for (const char of decoder.decode(chunk, { stream: true })) { if (char === '\n') newlines++; if (/\s/u.test(char)) inWord = false; else if (!inWord) { words++; inWord = true; } }
      }
      for (const char of decoder.decode()) { if (!/\s/u.test(char) && !inWord) words++; }
      const counts = [...(!flags.size || flags.has('l') ? [newlines] : []), ...(!flags.size || flags.has('w') ? [words] : []), ...(!flags.size || flags.has('c') ? [chars] : [])]; yield bytes(counts.join(' ') + '\n');
    } else if (name === 'sort') {
      const text = (await collect(previous!, signal)).toString('utf8'); const rows = text ? text.split('\n') : []; if (text.endsWith('\n')) rows.pop();
      rows.sort(compare); check(); if (flags.has('-r')) rows.reverse();
      const selected = flags.has('-u') ? [...new Set(rows)] : rows; if (selected.length) yield bytes(selected.join('\n') + '\n');
    } else if (name === 'uniq') {
      let last: string | undefined, count = 0;
      const render = () => !flags.has('-d') || count > 1 ? (flags.has('-c') ? `${count} ` : '') + last! + '\n' : '';
      for await (const line of lines(previous!, signal)) { const value = line.replace(/\n$/, ''); if (last !== undefined && last !== value) { yield bytes(render()); count = 0; } last = value; count++; }
      if (last !== undefined) yield bytes(render());
    } else if (name === 'cut') {
      for await (const line of lines(previous!, signal)) {
        const value = line.replace(/\n$/, ''); const columns = value.split(cmd.delimiter);
        yield bytes((columns.length === 1 ? value : columns.filter((_column, index) => cmd.fields.some(([from, to]) => index + 1 >= from && index + 1 <= to)).join(cmd.delimiter)) + (line.endsWith('\n') ? '\n' : ''));
      }
    }
    stage.exitCode = 0;
  }
  try {
    const plan = planGuestBash(input); command = plan.command; deadline = Date.now() + plan.timeout * 1000;
    timer = setTimeout(() => controller.abort(new DocumentToolError('EXECUTION_TIMEOUT', '执行超过超时限制')), plan.timeout * 1000);
    // Complete the entire plan's known-path preflight before starting any source.
    for (const group of plan.groups) for (const cmd of group) for (const path of cmd.name === 'pwd' ? [cwd] : cmd.paths) { check(); await files.entry(resolve(cwd, path)); }
    for (const pipeline of plan.groups) {
      const skipped = finalCode !== null && finalCode !== 0;
      const group: Group = { stages: pipeline.map(cmd => ({ command: cmd.name, exitCode: null, ...(skipped ? { skipped: true } : {}) })), exitCode: null, skipped };
      groups.push(group); if (skipped) continue;
      let output: Bytes | undefined;
      const iterators: AsyncGenerator<Uint8Array>[] = [];
      for (const [index, cmd] of pipeline.entries()) {
        const previous = output, stage = group.stages[index];
        const stream = execute(cmd, previous, stage); iterators.push(stream); output = stream;
      }
      try {
        const decoder = new TextDecoder();
        for await (const chunk of output!) {
          check(); const text = decoder.decode(chunk, { stream: true });
          const remaining = MAX_OUTPUT - Buffer.byteLength(stdout) - Buffer.byteLength(stderr);
          if (Buffer.byteLength(text) > remaining) { stdout += new TextDecoder().decode(Buffer.from(text).subarray(0, remaining), { stream: true }); bashError('LIMIT_EXCEEDED', '输出超过512KiB'); }
          stdout += text;
        }
        const pending = decoder.decode(); if (pending) { if (Buffer.byteLength(stdout + stderr + pending) > MAX_OUTPUT) bashError('LIMIT_EXCEEDED', '输出超过512KiB'); stdout += pending; }
      } finally {
        for (const iterator of iterators.reverse()) await iterator.return(undefined);
        for (const stage of group.stages) if (stage.exitCode === null) stage.termination = 'downstream_closed';
      }
      finalCode = group.exitCode = group.stages.at(-1)!.exitCode;
    }
    return { mode: 'guest-controlled' as const, command, groups, exitCode: finalCode, stdout, stderr, truncated: false, isError: false };
  } catch (error) {
    const failure = signal.aborted ? signal.reason : error;
    const code = failure instanceof DocumentToolError ? failure.code : 'BASH_READ_FAILED';
    return { mode: 'guest-controlled' as const, command, groups, exitCode: finalCode, stdout, stderr, truncated: code === 'LIMIT_EXCEEDED', isError: true, code, description: failure instanceof DocumentToolError ? failure.message : '无法安全完成检索，已停止后续读取' };
  } finally { if (timer) clearTimeout(timer); external?.removeEventListener('abort', cancel); }
}
