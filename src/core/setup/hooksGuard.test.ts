import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import {
  buildLefthookConfig,
  detectExternalTools,
  escapeYamlDoubleQuoted,
  getInstallHintsForPlatform,
  hasLefthookConfig,
  installLefthookHooks,
  writeLefthookConfig,
} from './hooksGuard';

describe('hooksGuard', () => {
  it('builds polyglot lefthook.yml with gitleaks, binary guards, and conventional commits', () => {
    const yml = buildLefthookConfig([
      STACK_PROFILES.node,
      STACK_PROFILES.python,
      STACK_PROFILES.go,
    ]);

    expect(yml).toContain('gitleaks protect --staged --redact');
    expect(yml).toContain('command -v gitleaks');
    expect(yml).toContain('node-eslint:');
    expect(yml).toContain('./node_modules/.bin/eslint');
    expect(yml).toContain('./node_modules/.bin/eslint.cmd');
    expect(yml).toContain('python-ruff-check:');
    expect(yml).toContain('go-fmt:');
    expect(yml).toContain('command -v ruff');
    expect(yml).toContain('command -v gofmt');
    expect(yml).toContain('conventional-commits:');
    expect(yml).toContain('feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert');
  });

  it('escapes backslashes before double quotes in YAML double-quoted scalars', () => {
    expect(escapeYamlDoubleQuoted('echo "a\\b"')).toBe('echo \\"a\\\\b\\"');

    const yml = buildLefthookConfig([
      {
        ...STACK_PROFILES.generic,
        lefthookCommands: [
          {
            id: 'custom-lint',
            glob: '*.{ts,tsx}',
            requiredBinary: 'custom-tool',
            runCommand: "custom-tool --msg 'it'\\''s \"ok\"'",
            installHint: 'npm i -D custom-tool',
          },
        ],
      },
    ]);

    expect(yml).toContain('custom-lint:');
    // Inside YAML double quotes, `\'` from sh single-quote escaping must become `\\'`
    expect(yml).toContain("\\\\'");
    expect(yml).toContain('\\"ok\\"');
  });

  it('builds valid lefthook.yml for generic stack with only gitleaks and commit-msg', () => {
    const yml = buildLefthookConfig([STACK_PROFILES.generic]);
    expect(yml).toContain('gitleaks:');
    expect(yml).toContain('conventional-commits:');
    expect(yml).not.toContain('node-eslint:');
  });

  it('writes lefthook.yml without overwriting unless overwrite is true', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-hooks-'));
    try {
      expect(await hasLefthookConfig(tmpDir)).toBe(false);

      const first = await writeLefthookConfig(tmpDir, [STACK_PROFILES.rust], false);
      expect(first.written).toBe(true);
      expect(first.alreadyExists).toBe(false);
      expect(await hasLefthookConfig(tmpDir)).toBe(true);

      await writeFile(path.join(tmpDir, 'lefthook.yml'), 'custom: true\n', 'utf8');
      const blocked = await writeLefthookConfig(tmpDir, [STACK_PROFILES.rust], false);
      expect(blocked.written).toBe(false);
      expect(blocked.alreadyExists).toBe(true);
      expect(await readFile(path.join(tmpDir, 'lefthook.yml'), 'utf8')).toBe('custom: true\n');

      const overwritten = await writeLefthookConfig(tmpDir, [STACK_PROFILES.rust], true);
      expect(overwritten.written).toBe(true);
      expect(await readFile(path.join(tmpDir, 'lefthook.yml'), 'utf8')).toContain('rust-fmt:');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('detects external binaries and provides OS-specific install hints', async () => {
    const status = await detectExternalTools({
      platform: 'darwin',
      execCheck: async (cmd) => cmd === 'gh',
    });

    expect(status.gh).toBe(true);
    expect(status.lefthook).toBe(false);
    expect(status.gitleaks).toBe(false);
    expect(status.installCommands.lefthook).toBe('brew install lefthook');
    expect(status.installCommands.gitleaks).toBe('brew install gitleaks');
  });

  it('passes staged_files outside sh -c single quotes via "$@" to prevent shell injection', async () => {
    const yml = buildLefthookConfig([STACK_PROFILES.node, STACK_PROFILES.python]);
    expect(yml).toContain('\\"$@\\"');
    expect(yml).toContain('\' -- {staged_files}"');
    // Ensure {staged_files} is never interpolated inside the sh -c '...' body
    expect(yml).not.toMatch(/sh -c '[^']*\{staged_files\}[^']*'/);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-hooks-exec-'));
    try {
      const fakeBin = path.join(tmpDir, 'fake-linter');
      await writeFile(
        fakeBin,
        '#!/bin/sh\nfor arg in "$@"; do printf "ARG:%s\\n" "$arg"; done\n',
        'utf8',
      );
      await chmod(fakeBin, 0o755);

      const cmdYml = buildLefthookConfig([
        {
          ...STACK_PROFILES.generic,
          lefthookCommands: [
            {
              id: 'fake-lint',
              glob: '*.ts',
              requiredBinary: fakeBin,
              runCommand: `${fakeBin} --fix {staged_files}`,
              installHint: 'n/a',
            },
          ],
        },
      ]);

      const match = /run: "sh -c '(.+)' -- \{staged_files\}"/.exec(cmdYml);
      expect(match?.[1]).toBeTruthy();
      const body = match![1]!.replace(/\\"/g, '"').replace(/'\\''/g, "'");

      const output = execFileSync(
        'sh',
        ['-c', body, '--', "it's a file.ts", 'space file.ts', '$(echo PWNED).ts'],
        { encoding: 'utf8' },
      );

      expect(output).toBe(
        ['ARG:--fix', "ARG:it's a file.ts", 'ARG:space file.ts', 'ARG:$(echo PWNED).ts', ''].join(
          '\n',
        ),
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('provides OS-specific install hints, detects .lefthook.yml, emits stage_fixed, and skips missing binaries gracefully', async () => {
    const winHints = getInstallHintsForPlatform('win32');
    expect(winHints.lefthook).toContain('winget');
    expect(winHints.gitleaks).toContain('winget');

    const linuxHints = getInstallHintsForPlatform('linux');
    expect(linuxHints.lefthook).toContain('go install');
    expect(linuxHints.gitleaks).toContain('gitleaks');

    const yml = buildLefthookConfig([STACK_PROFILES.node]);
    expect(yml).toContain('stage_fixed: true');

    const missingBinYml = buildLefthookConfig([
      {
        ...STACK_PROFILES.generic,
        lefthookCommands: [
          {
            id: 'missing-tool',
            glob: '*.ts',
            requiredBinary: 'definitely-not-installed-binary-xyz',
            runCommand: 'definitely-not-installed-binary-xyz {staged_files}',
            installHint: 'install missing-tool',
          },
        ],
      },
    ]);
    const match = /run: "sh -c '(.+)' -- \{staged_files\}"/.exec(missingBinYml);
    expect(match?.[1]).toBeTruthy();
    const body = match![1]!.replace(/\\"/g, '"').replace(/'\\''/g, "'");
    const skipOut = execFileSync('sh', ['-c', body, '--', 'a.ts'], { encoding: 'utf8' });
    expect(skipOut).toContain('skipping missing-tool');

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-hooks-dotfile-'));
    try {
      await writeFile(path.join(tmpDir, '.lefthook.yml'), 'pre-commit: {}\n', 'utf8');
      expect(await hasLefthookConfig(tmpDir)).toBe(true);

      const failInstall = await installLefthookHooks(tmpDir);
      expect(failInstall.installed).toBe(false);
      expect(failInstall.errorMessage).toBeTruthy();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
