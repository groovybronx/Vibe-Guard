import { describe, expect, it } from 'vitest';
import { buildLaunchConfigForStack, detectStackFromFiles, type DetectedStack } from './debugConfig';
import { computeUpdatedGitignore } from './envGuard';

describe('envGuard.computeUpdatedGitignore', () => {
  it('creates a new .gitignore with .env and .env.* when file is absent', () => {
    const result = computeUpdatedGitignore(null);
    expect(result.changed).toBe(true);
    expect(result.addedEntries).toEqual(['.env', '.env.*']);
    expect(result.nextContent).toContain('.env\n');
    expect(result.nextContent).toContain('.env.*\n');
  });

  it('appends only missing entries and preserves existing content without trailing newline', () => {
    const existing = '# existing\nnode_modules/\n.env';
    const result = computeUpdatedGitignore(existing);
    expect(result.changed).toBe(true);
    expect(result.addedEntries).toEqual(['.env.*']);
    expect(result.nextContent).toBe('# existing\nnode_modules/\n.env\n.env.*\n');
  });

  it('does not modify .gitignore or create duplicates when both entries exist', () => {
    const existing = 'node_modules/\n.env\n.env.*\ndist/\n';
    const result = computeUpdatedGitignore(existing);
    expect(result.changed).toBe(false);
    expect(result.addedEntries).toEqual([]);
    expect(result.nextContent).toBe(existing);
  });

  it('does not redundantly append .env entries when .env* already covers them', () => {
    const existing = 'node_modules/\n.env*\n';
    const result = computeUpdatedGitignore(existing);
    expect(result.changed).toBe(false);
    expect(result.addedEntries).toEqual([]);
    expect(result.nextContent).toBe(existing);
  });

  it('re-protects .env when a later negation rule (!.env) un-ignores it', () => {
    const existing = '.env*\n!.env\n';
    const result = computeUpdatedGitignore(existing);
    expect(result.changed).toBe(true);
    expect(result.addedEntries).toEqual(['.env']);
    expect(result.nextContent).toBe('.env*\n!.env\n.env\n');
  });
});

describe('debugConfig.detectStackFromFiles', () => {
  it('detects VS Code / Antigravity extension', () => {
    expect(
      detectStackFromFiles({
        packageJsonContent: JSON.stringify({ engines: { vscode: '^1.90.0' } }),
      }),
    ).toBe('vscode-extension');
  });

  it('detects Next.js', () => {
    expect(
      detectStackFromFiles({
        packageJsonContent: JSON.stringify({ dependencies: { next: '15.0.0', react: '19.0.0' } }),
      }),
    ).toBe('nextjs');
  });

  it('detects Vite', () => {
    expect(
      detectStackFromFiles({
        packageJsonContent: JSON.stringify({ devDependencies: { vite: '^6.0.0' } }),
      }),
    ).toBe('vite');
  });

  it('detects Node.js', () => {
    expect(
      detectStackFromFiles({
        packageJsonContent: JSON.stringify({ dependencies: { express: '^5.0.0' } }),
      }),
    ).toBe('nodejs');
  });

  it('detects Python via pyproject.toml or requirements.txt', () => {
    expect(detectStackFromFiles({ hasPyproject: true })).toBe('python');
    expect(detectStackFromFiles({ hasRequirements: true })).toBe('python');
  });
});

describe('debugConfig.buildLaunchConfigForStack', () => {
  it('produces valid JSON launch configurations for all 5 stacks', () => {
    const stacks: DetectedStack[] = ['vscode-extension', 'nextjs', 'vite', 'nodejs', 'python'];
    for (const stack of stacks) {
      const config = buildLaunchConfigForStack(stack);
      const serialized = JSON.stringify(config, null, 2);
      const parsed = JSON.parse(serialized) as { version: string; configurations: unknown[] };
      expect(parsed.version).toBe('0.2.0');
      expect(parsed.configurations.length).toBeGreaterThan(0);
    }
  });
});
