import * as path from 'node:path';
import {
  extractCommandSubstitutions,
  type ShellToken,
  splitShellSegments,
  tokenizeShellSegment,
} from './shellTokenizer';

const MAX_RECURSION_DEPTH = 4;

const flagSet = (flags: string): ReadonlySet<string> => new Set(flags.split(' '));

const GIT_VALUE_GLOBAL_FLAGS = flagSet(
  '-C -c --git-dir --work-tree --namespace --super-prefix --config-env',
);
const GIT_PUSH_VALUE_FLAGS = flagSet('-o --push-option --repo --receive-pack --exec');
const GIT_RESTORE_VALUE_FLAGS = flagSet('-s --source');
const DIRECT_WORKTREE_TARGETS = flagSet('. ./ :/ :/* * ** ./* ./**');
const MAGIC_WORKTREE_REST_TARGETS = new Set([
  '',
  '.',
  './',
  '/',
  '*',
  '**',
  '/*',
  '/**',
  './*',
  './**',
]);
const SHELL_CONTROL_KEYWORDS = flagSet('if then else elif do while until !');
const SHELL_INTERPRETERS = flagSet('sh bash zsh dash ksh ash');
const FIND_EXEC_FLAGS = flagSet('-exec -execdir -ok -okdir');
const FIND_NAME_FILTER_FLAGS = flagSet('-name -iname -path -wholename -ipath -iwholename');

const CATASTROPHIC_LITERAL_RM_TARGETS = flagSet('/ ~ ~/ $HOME $HOME/ ${HOME} ${HOME}/');
const ROOT_HOME_GLOB_PREFIXES = ['/', '~/', '$HOME/', '${HOME}/'] as const;

const WRAPPER_VALUE_FLAGS: Record<string, ReadonlySet<string>> = {
  sudo: flagSet('-u -g -C -h -p -r -t -T -U -D -R --user --group --host --prompt'),
  doas: flagSet('-u -C'),
  env: flagSet('-u -C -S --unset --chdir --split-string'),
  nice: flagSet('-n --adjustment'),
  timeout: flagSet('-k -s --kill-after --signal'),
  xargs: flagSet('-I -L -n -P -d -E -s -a'),
  time: new Set(),
  nohup: new Set(),
  exec: new Set(),
  command: new Set(),
  builtin: new Set(),
};

function stripGroupingChars(tokens: readonly ShellToken[]): ShellToken[] {
  const cleaned: ShellToken[] = [];
  for (const raw of tokens) {
    if (raw.value.includes('{}')) {
      cleaned.push(raw);
      continue;
    }
    const stripped = raw.value.replace(/^[({]+/, '').replace(/[)}]+$/, '');
    if (stripped.length > 0) {
      cleaned.push({ value: stripped, hasUnquotedGlob: raw.hasUnquotedGlob });
    }
  }
  return cleaned;
}

function skipWrapperArgs(
  wrapperName: string,
  tokens: readonly ShellToken[],
  startIdx: number,
): number {
  const valueFlags = WRAPPER_VALUE_FLAGS[wrapperName] ?? new Set<string>();
  let idx = startIdx;
  while (idx < tokens.length) {
    const token = tokens[idx]?.value ?? '';
    if (token === '--') {
      idx += 1;
      break;
    }
    if (token.startsWith('-') && token.length > 1) {
      idx += valueFlags.has(token) ? 2 : 1;
      continue;
    }
    if (wrapperName === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      idx += 1;
      continue;
    }
    break;
  }
  if (wrapperName === 'timeout' && idx < tokens.length) {
    idx += 1;
  }
  return idx;
}

function unwrapCommandTokens(
  rawTokens: readonly ShellToken[],
  depth: number,
): { binBase: string; args: ShellToken[] } | { nestedReason: string } | null {
  const tokens = stripGroupingChars(rawTokens);
  let idx = 0;

  while (idx < tokens.length) {
    const token = tokens[idx]?.value ?? '';
    const lower = token.toLowerCase();
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || SHELL_CONTROL_KEYWORDS.has(lower)) {
      idx += 1;
      continue;
    }

    const base = path.posix.basename(token.replace(/\\/g, '/')).toLowerCase();
    if (base in WRAPPER_VALUE_FLAGS) {
      idx = skipWrapperArgs(base, tokens, idx + 1);
      continue;
    }

    if (SHELL_INTERPRETERS.has(base)) {
      let shIdx = idx + 1;
      while (shIdx < tokens.length) {
        const shTok = tokens[shIdx]?.value ?? '';
        if (shTok === '-c' || /^-[a-zA-Z]*c$/.test(shTok)) {
          const script = tokens[shIdx + 1]?.value;
          const nestedReason = script ? isDestructiveShellCommandInternal(script, depth + 1) : null;
          if (nestedReason) return { nestedReason };
          break;
        }
        if (!shTok.startsWith('-')) break;
        shIdx += 1;
      }
      return null;
    }

    return { binBase: base, args: tokens.slice(idx + 1) };
  }

  return null;
}

function isGitDirectoryTarget(target: string): boolean {
  const normalized = target.replace(/\\/g, '/').replace(/\/+$/, '');
  const trimmed = normalized.startsWith('./') ? normalized.slice(2) : normalized;
  return (
    trimmed === '.git' ||
    trimmed.endsWith('/.git') ||
    trimmed.startsWith('.git/') ||
    trimmed.includes('/.git/')
  );
}

function isCatastrophicRmTarget(token: ShellToken): boolean {
  const normalized = token.value.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (CATASTROPHIC_LITERAL_RM_TARGETS.has(normalized)) {
    return true;
  }
  if (!token.hasUnquotedGlob) {
    return false;
  }
  for (const prefix of ROOT_HOME_GLOB_PREFIXES) {
    if (!normalized.startsWith(prefix)) continue;
    const remainder = normalized.slice(prefix.length);
    if (remainder.length > 0 && !remainder.includes('/') && /[*?[]/.test(remainder)) {
      return true;
    }
  }
  return false;
}

function inspectRmArgs(args: readonly ShellToken[]): string | null {
  let hasRecursive = false;
  let afterDoubleDash = false;
  const targets: ShellToken[] = [];

  for (const argToken of args) {
    const arg = argToken.value;
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith('-') && arg.length > 1) {
      if (arg === '--recursive' || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(arg)) hasRecursive = true;
      continue;
    }
    targets.push(argToken);
  }
  if (!hasRecursive) return null;

  for (const target of targets) {
    if (isGitDirectoryTarget(target.value)) {
      return 'VibeGuard: Removing .git will destroy all repository history and snapshots. Confirm if intentional.';
    }
    if (isCatastrophicRmTarget(target)) {
      return 'VibeGuard: Recursive deletion of root or home directory is catastrophic. Confirm if intentional.';
    }
  }

  return null;
}

function isWholeWorktreeTarget(target: string): boolean {
  const trimmed = target.trim();
  if (DIRECT_WORKTREE_TARGETS.has(trimmed)) {
    return true;
  }
  const magicMatch = /^:\(([^)]*)\)(.*)$/.exec(trimmed);
  if (!magicMatch) {
    return false;
  }
  const keywords = (magicMatch[1] ?? '')
    .split(',')
    .map((kw) => kw.trim().toLowerCase())
    .filter((kw) => kw.length > 0);
  if (keywords.some((kw) => kw === 'exclude' || kw.startsWith('!') || kw.startsWith('^'))) {
    return false;
  }
  const rest = (magicMatch[2] ?? '').trim();
  return MAGIC_WORKTREE_REST_TARGETS.has(rest);
}

function extractPushPositionalArgs(args: readonly string[]): string[] {
  const positional: string[] = [];
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (GIT_PUSH_VALUE_FLAGS.has(arg)) {
      i += 1;
      continue;
    }
    if (!arg.startsWith('-')) positional.push(arg);
  }
  return positional;
}

function inspectGitPush(args: readonly string[]): string | null {
  const hasSafeLease = args.some(
    (a) => a === '--force-with-lease' || a.startsWith('--force-with-lease='),
  );
  const hasForceFlag = args.some(
    (a) =>
      a === '--force' || a === '--force=true' || a === '-f' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a),
  );
  const hasDeleteFlag = args.some(
    (a) => a === '--delete' || a === '-d' || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(a),
  );

  const posArgs = extractPushPositionalArgs(args);
  const hasForceRefspec = posArgs.some((a) => a.startsWith('+'));
  const targetsDefaultBranch =
    posArgs.length < 2 ||
    posArgs.some((a) => /(?:^|[:/])(?:main|master)$/.test(a.replace(/^\+/, '')));

  if ((hasForceFlag || hasForceRefspec) && !hasSafeLease && targetsDefaultBranch) {
    return 'VibeGuard: Force-pushing to the default branch can permanently overwrite commit history. Confirm if this is intentional.';
  }

  const deletesDefaultByRefspec = posArgs.some((a) =>
    /^:(?:refs\/heads\/)?(?:main|master)$/.test(a),
  );
  const deletesDefaultByFlag =
    hasDeleteFlag && posArgs.some((a) => /(?:^|\/)(?:main|master)$/.test(a));
  if (deletesDefaultByRefspec || deletesDefaultByFlag) {
    return 'VibeGuard: Deleting the default branch on remote is destructive. Confirm if this is intentional.';
  }

  return null;
}

function inspectGitClean(args: readonly string[]): string | null {
  const hasForce = args.some(
    (a) => a === '--force' || a === '-f' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a),
  );
  const hasDryRun = args.some(
    (a) => a === '--dry-run' || a === '-n' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a),
  );
  if (hasForce && !hasDryRun) {
    return 'VibeGuard: `git clean -f` permanently deletes untracked files. Run with `-n` (dry-run) first or confirm if intentional.';
  }
  return null;
}

function inspectGitCheckout(args: readonly string[]): string | null {
  const doubleDashIdx = args.indexOf('--');
  if (doubleDashIdx !== -1) {
    const pathArgs = args.slice(doubleDashIdx + 1);
    if (pathArgs.some((a) => isWholeWorktreeTarget(a))) {
      return 'VibeGuard: `git checkout -- .` discards all local uncommitted work in the working tree. Consider creating a VibeGuard snapshot first.';
    }
    return null;
  }

  const createsBranch = args.some((a) => a === '-b' || a === '-B' || a === '--orphan');
  if (createsBranch) {
    return null;
  }

  const positional = args.filter((a) => !a.startsWith('-'));
  if (positional.length > 0 && positional.every((a) => isWholeWorktreeTarget(a))) {
    return 'VibeGuard: `git checkout -- .` discards all local uncommitted work in the working tree. Consider creating a VibeGuard snapshot first.';
  }
  return null;
}

function inspectGitRestore(args: readonly string[]): string | null {
  let hasStaged = false;
  let hasWorktree = false;
  let afterDoubleDash = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && GIT_RESTORE_VALUE_FLAGS.has(arg)) {
      i += 1;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith('-')) {
      if (arg === '--staged' || arg === '-S' || /^-[a-zA-Z]*S[a-zA-Z]*$/.test(arg)) {
        hasStaged = true;
      }
      if (arg === '--worktree' || arg === '-W' || /^-[a-zA-Z]*W[a-zA-Z]*$/.test(arg)) {
        hasWorktree = true;
      }
      continue;
    }
    positional.push(arg);
  }

  const affectsWorktree = !hasStaged || hasWorktree;
  if (affectsWorktree && positional.some((a) => isWholeWorktreeTarget(a))) {
    return 'VibeGuard: `git restore .` discards all local uncommitted work in the working tree. Consider creating a VibeGuard snapshot first.';
  }
  return null;
}

function inspectGitArgs(rawArgs: readonly ShellToken[]): string | null {
  const args = rawArgs.map((t) => t.value);
  let idx = 0;
  while (idx < args.length) {
    const token = args[idx] ?? '';
    if (!token.startsWith('-') || token === '-') {
      const subcommand = token.toLowerCase();
      const subArgs = args.slice(idx + 1);

      if (subcommand === 'push') return inspectGitPush(subArgs);
      if (subcommand === 'reset' && subArgs.includes('--hard')) {
        return 'VibeGuard: `git reset --hard` discards all local uncommitted work. Consider creating a VibeGuard snapshot first.';
      }
      if (subcommand === 'clean') return inspectGitClean(subArgs);
      if (subcommand === 'checkout') return inspectGitCheckout(subArgs);
      if (subcommand === 'restore') return inspectGitRestore(subArgs);
      return null;
    }
    if (GIT_VALUE_GLOBAL_FLAGS.has(token)) {
      idx += 2;
      continue;
    }
    idx += 1;
  }

  return null;
}

function collectFindPlaceholderCandidates(prefixTokens: readonly ShellToken[]): ShellToken[] {
  const candidates: ShellToken[] = [];
  let hasRestrictiveFilter = false;
  let hasFileOnlyType = false;

  for (let i = 0; i < prefixTokens.length; i += 1) {
    const val = prefixTokens[i]?.value ?? '';
    if (FIND_NAME_FILTER_FLAGS.has(val)) {
      hasRestrictiveFilter = true;
      const pattern = (prefixTokens[i + 1]?.value ?? '').toLowerCase();
      if (pattern.includes('.git') || pattern === '*' || pattern === '.*') {
        candidates.push({ value: '.git', hasUnquotedGlob: false });
      }
      i += 1;
      continue;
    }
    if (val === '-type' && prefixTokens[i + 1]?.value === 'f') {
      hasFileOnlyType = true;
      i += 1;
      continue;
    }
    if (isGitDirectoryTarget(val)) {
      candidates.push({ value: '.git', hasUnquotedGlob: false });
    } else if (
      CATASTROPHIC_LITERAL_RM_TARGETS.has(val.replace(/\\/g, '/').replace(/\/{2,}/g, '/'))
    ) {
      candidates.push(prefixTokens[i]!);
    }
  }

  if (!hasRestrictiveFilter && !hasFileOnlyType) {
    candidates.push({ value: '.git', hasUnquotedGlob: false });
  }
  return candidates;
}

function inspectFindArgs(args: readonly ShellToken[], depth: number): string | null {
  if (depth > MAX_RECURSION_DEPTH) return null;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i]?.value ?? '';
    if (!FIND_EXEC_FLAGS.has(flag)) continue;
    const prefixTokens = args.slice(0, i);
    const execTokens: ShellToken[] = [];
    let j = i + 1;
    while (j < args.length) {
      const tok = args[j]!;
      if (tok.value === ';' || tok.value === '+') break;
      execTokens.push(tok);
      j += 1;
    }
    if (execTokens.length > 0) {
      const nestedReason = inspectTokensForDestructiveCommand(execTokens, depth + 1);
      if (nestedReason) return nestedReason;

      if (execTokens.some((tok) => tok.value.includes('{}'))) {
        for (const candidate of collectFindPlaceholderCandidates(prefixTokens)) {
          const substituted = execTokens.map((tok) =>
            tok.value.includes('{}')
              ? {
                  value: tok.value.replaceAll('{}', candidate.value),
                  hasUnquotedGlob: tok.hasUnquotedGlob || candidate.hasUnquotedGlob,
                }
              : tok,
          );
          const subReason = inspectTokensForDestructiveCommand(substituted, depth + 1);
          if (subReason) return subReason;
        }
      }
    }
    i = j;
  }
  return null;
}

function inspectTokensForDestructiveCommand(
  tokens: readonly ShellToken[],
  depth: number,
): string | null {
  if (depth > MAX_RECURSION_DEPTH) return null;
  const unwrapped = unwrapCommandTokens(tokens, depth);
  if (!unwrapped) return null;
  if ('nestedReason' in unwrapped) return unwrapped.nestedReason;
  if (unwrapped.binBase === 'rm') return inspectRmArgs(unwrapped.args);
  if (unwrapped.binBase === 'git') return inspectGitArgs(unwrapped.args);
  if (unwrapped.binBase === 'find') return inspectFindArgs(unwrapped.args, depth);
  return null;
}

function isDestructiveShellCommandInternal(commandLine: string, depth: number): string | null {
  if (depth > MAX_RECURSION_DEPTH) return null;
  const cmd = commandLine.trim();
  if (cmd.length === 0) return null;

  for (const nestedCmd of extractCommandSubstitutions(cmd)) {
    const nestedReason = isDestructiveShellCommandInternal(nestedCmd, depth + 1);
    if (nestedReason) return nestedReason;
  }

  for (const segment of splitShellSegments(cmd)) {
    const reason = inspectTokensForDestructiveCommand(tokenizeShellSegment(segment), depth);
    if (reason) return reason;
  }
  return null;
}

/**
 * Detects destructive Git and filesystem commands that require explicit confirmation.
 */
export function isDestructiveShellCommand(commandLine: string): string | null {
  return isDestructiveShellCommandInternal(commandLine, 0);
}
