import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import {
  buildGithubCiWorkflow,
  buildPolyglotGithubCiWorkflow,
  detectAvailableCiScripts,
  detectPackageManager,
  getWorkspaceCiScripts,
  hasDetectableCi,
  hasGithubWorkflow,
  writeGithubCiWorkflow,
} from './githubWorkflow';

describe('githubWorkflow', () => {
  it('detects only scripts actually present in package.json', () => {
    const pkg = JSON.stringify({
      scripts: {
        dev: 'vite',
        lint: 'eslint src',
        build: 'vite build',
      },
    });
    expect(detectAvailableCiScripts(pkg)).toEqual(['lint', 'build']);
    expect(detectAvailableCiScripts(null)).toEqual([]);
  });

  it('detects package manager from lockfiles and generates adapted YAML', () => {
    expect(detectPackageManager({ hasPnpmLock: true })).toBe('pnpm');
    expect(detectPackageManager({ hasYarnLock: true })).toBe('yarn');
    expect(detectPackageManager({})).toBe('npm');

    const pnpmYaml = buildGithubCiWorkflow(['typecheck', 'test'], 'pnpm');
    expect(pnpmYaml).toContain('pnpm/action-setup@v4');
    expect(pnpmYaml).toContain('run: pnpm install --frozen-lockfile');
    expect(pnpmYaml).toContain('run: pnpm run typecheck');
    expect(pnpmYaml).toContain('run: pnpm run test');
    expect(pnpmYaml).toContain('concurrency:');
    expect(pnpmYaml).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(pnpmYaml).toMatch(/pull_request:\n\nconcurrency:/);
    expect(pnpmYaml).not.toContain('lint');

    expect(buildGithubCiWorkflow([], 'npm')).toBeNull();
    const customBranchYaml = buildGithubCiWorkflow(['test'], 'yarn', {
      defaultBranch: 'trunk',
      hasLockfile: false,
    });
    expect(customBranchYaml).toContain('      - trunk');
    expect(customBranchYaml).toContain('run: yarn install --frozen-lockfile');
    expect(customBranchYaml).not.toContain('cache:');
  });

  it('refuses to overwrite existing ci.yml unless overwrite is true', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-ci-test-'));
    try {
      await writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc' } }),
        'utf8',
      );
      await mkdir(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
      const ciPath = path.join(tmpDir, '.github', 'workflows', 'ci.yml');
      await writeFile(ciPath, 'name: Custom\n', 'utf8');

      const blocked = await writeGithubCiWorkflow(tmpDir, false);
      expect(blocked.written).toBe(false);
      expect(blocked.alreadyExists).toBe(true);
      expect(await readFile(ciPath, 'utf8')).toBe('name: Custom\n');

      const overwritten = await writeGithubCiWorkflow(tmpDir, true);
      expect(overwritten.written).toBe(true);
      expect(await readFile(ciPath, 'utf8')).toContain('run: npm run test');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores release-only workflows in hasGithubWorkflow until a CI workflow exists', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-wf-check-'));
    try {
      expect(await hasGithubWorkflow(tmpDir)).toBe(false);
      const workflowsDir = path.join(tmpDir, '.github', 'workflows');
      await mkdir(workflowsDir, { recursive: true });
      await writeFile(path.join(workflowsDir, 'release-please.yml'), 'name: Release\n', 'utf8');
      await writeFile(path.join(workflowsDir, 'release.yml'), 'name: Publish\n', 'utf8');

      expect(await hasGithubWorkflow(tmpDir)).toBe(false);

      await writeFile(path.join(workflowsDir, 'ci.yml'), 'name: CI\n', 'utf8');
      expect(await hasGithubWorkflow(tmpDir)).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds polyglot CI workflow for Python, Go, and PHP stacks', () => {
    const yaml = buildPolyglotGithubCiWorkflow([
      STACK_PROFILES.python,
      STACK_PROFILES.go,
      STACK_PROFILES.php,
    ]);
    expect(yaml).not.toBeNull();
    expect(yaml).toContain('actions/setup-python@v5');
    expect(yaml).toContain('pip install -r requirements.txt');
    expect(yaml).toContain('pip install -e .');
    expect(yaml).toContain('ruff check .');
    expect(yaml).toContain('actions/setup-go@v5');
    expect(yaml).toContain('go test ./...');
    expect(yaml).toContain('vendor/bin/pint --test');
    expect(yaml).toContain('vendor/bin/phpunit');
    expect(yaml).toMatch(/pull_request:\n\nconcurrency:/);

    expect(buildPolyglotGithubCiWorkflow([STACK_PROFILES.generic])).toBeNull();

    const polyglotAll = buildPolyglotGithubCiWorkflow(
      [
        STACK_PROFILES.node,
        STACK_PROFILES.rust,
        STACK_PROFILES.dart,
        STACK_PROFILES.dotnet,
        STACK_PROFILES.java,
      ],
      { scripts: ['lint'], packageManager: 'npm', defaultBranch: 'master', hasLockfile: false },
    );
    expect(polyglotAll).toContain('      - master');
    expect(polyglotAll).toContain('  node:');
    expect(polyglotAll).toContain('run: npm run lint');
    expect(polyglotAll).toContain('  rust:');
    expect(polyglotAll).toContain('cargo test');
    expect(polyglotAll).toContain('  dart:');
    expect(polyglotAll).toContain('dart-lang/setup-dart@v1');
    expect(polyglotAll).toContain('  dotnet:');
    expect(polyglotAll).toContain('dotnet test');
    expect(polyglotAll).toContain('  java:');
    expect(polyglotAll).toContain('actions/setup-java@v4');

    // Node with empty scripts is skipped in polyglot output
    expect(
      buildPolyglotGithubCiWorkflow([STACK_PROFILES.node], { scripts: [], packageManager: 'npm' }),
    ).toBeNull();
  });

  it('detects workspace CI scripts, detectable CI, ci.yaml non-duplication, and noScriptsDetected', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-ci-detect-'));
    try {
      expect(await getWorkspaceCiScripts(tmpDir)).toEqual([]);
      expect(await hasDetectableCi(tmpDir)).toBe(false);

      const emptyRes = await writeGithubCiWorkflow(tmpDir);
      expect(emptyRes.written).toBe(false);
      expect(emptyRes.noScriptsDetected).toBe(true);

      await writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ scripts: { test: 'vitest run' } }),
        'utf8',
      );
      expect(await getWorkspaceCiScripts(tmpDir)).toEqual(['test']);
      expect(await hasDetectableCi(tmpDir)).toBe(true);

      await mkdir(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
      const ciYamlPath = path.join(tmpDir, '.github', 'workflows', 'ci.yaml');
      await writeFile(ciYamlPath, 'name: Existing YAML\n', 'utf8');

      const existing = await writeGithubCiWorkflow(tmpDir, false);
      expect(existing.written).toBe(false);
      expect(existing.alreadyExists).toBe(true);
      expect(existing.filePath).toBe(ciYamlPath);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
