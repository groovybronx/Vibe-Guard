import * as path from 'node:path';

const MAX_RECURSION_DEPTH = 4;

const flagSet = (flags: string): ReadonlySet<string> => new Set(flags.split(' '));

const GIT_VALUE_GLOBAL_FLAGS = flagSet(
  '-C -c --git-dir --work-tree --namespace --super-prefix --config-env',
);
const GIT_PUSH_VALUE_FLAGS = flagSet('-o --push-option --repo --receive-pack --exec');
const GIT_RESTORE_VALUE_FLAGS = flagSet('-s --source');
const WORKTREE_ALL_TARGETS = flagSet('. ./ :/');
const SHELL_CONTROL_KEYWORDS = flagSet('if then else elif do while until !');
const SHELL_INTERPRETERS = flagSet('sh bash zsh dash ksh ash');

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

function splitShellSegments(commandLine: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  const flush = (): void => {
    if (current.trim().length > 0) segments.push(current);
    current = '';
  };

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? '';
    const next = commandLine[i + 1] ?? '';
    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < commandLine.length) {
        current += ch + next;
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < commandLine.length) {
      current += ch + next;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush();
      i += 1;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return segments;
}

function tokenizeShellSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let hasToken = false;
  const pushToken = (): void => {
    if (hasToken) {
      tokens.push(current);
      current = '';
      hasToken = false;
    }
  };

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? '';
    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < segment.length) {
        current += segment[i + 1] ?? '';
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < segment.length) {
      current += segment[i + 1] ?? '';
      i += 1;
      hasToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      pushToken();
      continue;
    }
    current += ch;
    hasToken = true;
  }
  pushToken();
  return tokens;
}

function extractCommandSubstitutions(commandLine: string): string[] {
  const nested: string[] = [];
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i] ?? '';
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === '\\' && i + 1 < commandLine.length) {
      i += 1;
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }
    if (quote === null && ch === "'") {
      quote = "'";
      continue;
    }
    if (ch === '$' && commandLine[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      while (j < commandLine.length && depth > 0) {
        const inner = commandLine[j] ?? '';
        if (inner === '\\' && j + 1 < commandLine.length) {
          j += 2;
          continue;
        }
        if (inner === '(') depth += 1;
        else if (inner === ')') depth -= 1;
        j += 1;
      }
      if (depth === 0) nested.push(commandLine.slice(i + 2, j - 1));
      i = j - 1;
      continue;
    }
    if (ch === '`') {
      const endIdx = commandLine.indexOf('`', i + 1);
      if (endIdx !== -1) {
        nested.push(commandLine.slice(i + 1, endIdx));
        i = endIdx;
      }
    }
  }
  return nested;
}

function stripGroupingChars(tokens: readonly string[]): string[] {
  const cleaned: string[] = [];
  for (const raw of tokens) {
    const stripped = raw.replace(/^[({]+/, '').replace(/[)}]+$/, '');
    if (stripped.length > 0) {
      cleaned.push(stripped);
    }
  }
  return cleaned;
}

function skipWrapperArgs(wrapperName: string, tokens: readonly string[], startIdx: number): number {
  const valueFlags = WRAPPER_VALUE_FLAGS[wrapperName] ?? new Set<string>();
  let idx = startIdx;
  while (idx < tokens.length) {
    const token = tokens[idx] ?? '';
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
  rawTokens: readonly string[],
  depth: number,
): { binBase: string; args: string[] } | { nestedReason: string } | null {
  const tokens = stripGroupingChars(rawTokens);
  let idx = 0;

  while (idx < tokens.length) {
    const token = tokens[idx] ?? '';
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
        const shTok = tokens[shIdx] ?? '';
        if (shTok === '-c' || /^-[a-zA-Z]*c$/.test(shTok)) {
          const script = tokens[shIdx + 1];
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

const CATASTROPHIC_RM_TARGETS = flagSet(
  '/ /* ~ ~/ ~/* $HOME $HOME/ $HOME/* ${HOME} ${HOME}/ ${HOME}/*',
);

function isCatastrophicRmTarget(target: string): boolean {
  const normalized = target.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  return CATASTROPHIC_RM_TARGETS.has(normalized);
}

function inspectRmArgs(args: readonly string[]): string | null {
  let hasRecursive = false;
  let afterDoubleDash = false;
  const targets: string[] = [];

  for (const arg of args) {
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith('-') && arg.length > 1) {
      if (arg === '--recursive' || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(arg)) hasRecursive = true;
      continue;
    }
    targets.push(arg);
  }
  if (!hasRecursive) return null;

  for (const target of targets) {
    if (isGitDirectoryTarget(target)) {
      return 'VibeGuard: Removing .git will destroy all repository history and snapshots. Confirm if intentional.';
    }
    if (isCatastrophicRmTarget(target)) {
      return 'VibeGuard: Recursive deletion of root or home directory is catastrophic. Confirm if intentional.';
    }
  }

  return null;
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
    if (pathArgs.some((a) => WORKTREE_ALL_TARGETS.has(a))) {
      return 'VibeGuard: `git checkout -- .` discards all local uncommitted work in the working tree. Consider creating a VibeGuard snapshot first.';
    }
    return null;
  }

  const createsBranch = args.some((a) => a === '-b' || a === '-B' || a === '--orphan');
  if (createsBranch) {
    return null;
  }

  const positional = args.filter((a) => !a.startsWith('-'));
  if (positional.length > 0 && positional.every((a) => WORKTREE_ALL_TARGETS.has(a))) {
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
  if (affectsWorktree && positional.some((a) => WORKTREE_ALL_TARGETS.has(a))) {
    return 'VibeGuard: `git restore .` discards all local uncommitted work in the working tree. Consider creating a VibeGuard snapshot first.';
  }
  return null;
}

function inspectGitArgs(args: readonly string[]): string | null {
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

function isDestructiveShellCommandInternal(commandLine: string, depth: number): string | null {
  if (depth > MAX_RECURSION_DEPTH) return null;
  const cmd = commandLine.trim();
  if (cmd.length === 0) return null;

  for (const nestedCmd of extractCommandSubstitutions(cmd)) {
    const nestedReason = isDestructiveShellCommandInternal(nestedCmd, depth + 1);
    if (nestedReason) return nestedReason;
  }

  for (const segment of splitShellSegments(cmd)) {
    const unwrapped = unwrapCommandTokens(tokenizeShellSegment(segment), depth);
    if (!unwrapped) continue;
    if ('nestedReason' in unwrapped) return unwrapped.nestedReason;
    if (unwrapped.binBase === 'rm') {
      const reason = inspectRmArgs(unwrapped.args);
      if (reason) return reason;
    } else if (unwrapped.binBase === 'git') {
      const reason = inspectGitArgs(unwrapped.args);
      if (reason) return reason;
    }
  }
  return null;
}

/**
 * Detects destructive Git and filesystem commands that require explicit confirmation.
 */
export function isDestructiveShellCommand(commandLine: string): string | null {
  return isDestructiveShellCommandInternal(commandLine, 0);
}
