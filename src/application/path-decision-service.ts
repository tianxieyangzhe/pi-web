import {
  PathDecisionSetupError,
  type PathDecision,
  type PathDecisionResult,
  type PathDecisionRules,
  type PathIdentityPort,
  type PathRootIdentity,
} from './ports/path-decision';

type ParsedPath = { segments: string[]; prefix: string[]; glob: boolean };
type Rule = ParsedPath & { rootPath: string; identity: PathRootIdentity };

function validString(value: string): boolean {
  return value.length > 0 && !value.includes('\0') && Buffer.byteLength(value, 'utf8') <= 4096;
}

function validBatch(paths: unknown): paths is string[] {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 128) return false;
  let bytes = 0;
  for (const path of paths) {
    if (typeof path !== 'string') return false;
    bytes += Buffer.byteLength(path, 'utf8');
    if (bytes > 64 * 1024) return false;
  }
  return true;
}

function parsePath(path: string): ParsedPath | null {
  if (!validString(path) || !path.startsWith('/') || path.startsWith('//') || /[\\\[\]{}]|[!?+*@]\(|\$[\w(]|`/u.test(path)) return null;
  const glob = /[*?]/u.test(path);
  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (glob) return null;
      segments.pop();
      continue;
    }
    if (segment.includes('**') && segment !== '**') return null;
    segments.push(segment);
  }
  const wildcard = segments.findIndex(segment => /[*?]/u.test(segment));
  if (wildcard === 0) return null;
  return { segments, prefix: wildcard < 0 ? segments : segments.slice(0, wildcard), glob };
}

function startsWithSegments(path: readonly string[], prefix: readonly string[]): boolean {
  return prefix.every((segment, index) => path[index] === segment);
}

// A star can consume more items on a mismatch, with no regex backtracking or recursion.
function matches<T>(pattern: readonly T[], input: readonly T[], isStar: (value: T) => boolean, equal: (pattern: T, value: T) => boolean): boolean {
  let token = 0;
  let item = 0;
  let star = -1;
  let consumed = 0;
  while (item < input.length) {
    if (token < pattern.length && isStar(pattern[token])) {
      star = token++;
      consumed = item;
    } else if (token < pattern.length && equal(pattern[token], input[item])) {
      token++;
      item++;
    } else if (star >= 0) {
      token = star + 1;
      item = ++consumed;
    } else {
      return false;
    }
  }
  return pattern.slice(token).every(isStar);
}

function covers(rule: Rule, request: ParsedPath): boolean {
  if (!rule.glob) return startsWithSegments(request.prefix, rule.prefix);
  if (request.glob) {
    const samePattern = rule.segments.length === request.segments.length && startsWithSegments(request.segments, rule.segments);
    const entireDirectory = rule.segments.length === rule.prefix.length + 1 && rule.segments.at(-1) === '**';
    return samePattern || (entireDirectory && startsWithSegments(request.prefix, rule.prefix));
  }
  return startsWithSegments(request.segments, rule.prefix) && matches(
    rule.segments.slice(rule.prefix.length),
    request.segments.slice(rule.prefix.length),
    part => part === '**',
    (pattern, value) => matches([...pattern], [...value], char => char === '*', (expected, actual) => expected === '?' || expected === actual),
  );
}

export async function createPathDecision({ allowedRoots }: PathDecisionRules, filesystem: PathIdentityPort): Promise<PathDecision> {
  if (!validBatch(allowedRoots)) throw new PathDecisionSetupError('路径规则为空、格式无效或超出限额');
  const rules: Rule[] = [];
  const roots = new Map<string, PathRootIdentity>();
  const seen = new Set<string>();
  for (const path of [...allowedRoots]) {
    const parsed = parsePath(path);
    if (!parsed) throw new PathDecisionSetupError('包含无效的目录或路径模式');
    const normalized = `/${parsed.segments.join('/')}`;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    const rootPath = `/${parsed.prefix.join('/')}`;
    let identity = roots.get(rootPath);
    if (!identity) {
      try {
        identity = await filesystem.resolveRoot(rootPath);
      } catch {
        throw new PathDecisionSetupError('至少一个允许目录无法访问或核验');
      }
      roots.set(rootPath, identity);
    }
    rules.push({ ...parsed, rootPath, identity });
  }

  return {
    async decide(paths): Promise<PathDecisionResult> {
      if (!validBatch(paths)) {
        return { allowed: false, code: 'PATH_INPUT_INVALID', path: null, description: '路径数组为空、格式无效或超出限额' };
      }
      const checked = new Set<string>();
      for (const path of [...paths]) {
        const parsed = parsePath(path);
        if (!parsed) return { allowed: false, code: 'PATH_INVALID', path, description: '路径或通配语法无效' };
        const normalized = `/${parsed.segments.join('/')}`;
        if (checked.has(normalized)) continue;
        const rule = rules.find(candidate => covers(candidate, parsed));
        if (!rule) {
          return parsed.glob
            ? { allowed: false, code: 'PATH_UNPROVABLE', path, description: '无法证明通配模式完全处于允许范围内' }
            : { allowed: false, code: 'PATH_DENIED', path, description: '路径超出允许范围' };
        }
        const status = await filesystem.verify(rule.rootPath, rule.identity, parsed.prefix.slice(rule.prefix.length), parsed.glob);
        if (status === 'link') return { allowed: false, code: 'PATH_DENIED', path, description: '允许目录下的路径包含符号链接' };
        if (status === 'unavailable') return { allowed: false, code: 'PATH_CHECK_UNAVAILABLE', path, description: '无法核验路径身份或目录已变化' };
        checked.add(normalized);
      }
      return { allowed: true };
    },
  };
}
