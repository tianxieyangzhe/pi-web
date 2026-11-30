export type PathDecisionResult =
  | { allowed: true }
  | { allowed: false; code: 'PATH_INPUT_INVALID'; path: null; description: string }
  | {
      allowed: false;
      code: 'PATH_DENIED' | 'PATH_INVALID' | 'PATH_UNPROVABLE' | 'PATH_CHECK_UNAVAILABLE';
      path: string;
      description: string;
    };

export type CheckPath = (paths: string[]) => Promise<PathDecisionResult>;
export type PathDecision = { decide: CheckPath };
export type PathDecisionRules = { allowedRoots: string[] };

export class PathDecisionSetupError extends Error {
  readonly code = 'PATH_RULES_UNAVAILABLE';

  constructor(readonly description: string) {
    super(description);
    this.name = 'PathDecisionSetupError';
  }
}

export type PathRootIdentity = Readonly<{ realPath: string; device: bigint; inode: bigint }>;

export interface PathIdentityPort {
  resolveRoot(path: string): Promise<PathRootIdentity>;
  verify(rootPath: string, identity: PathRootIdentity, descendants: readonly string[], requireDirectory: boolean): Promise<'verified' | 'link' | 'unavailable'>;
}
