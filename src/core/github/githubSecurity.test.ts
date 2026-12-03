import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import {
  buildDependabotConfig,
  configureGithubRepoSecurity,
  type GithubApiTransport,
  parseGithubOwnerRepo,
} from './githubSecurity';

describe('githubSecurity', () => {
  it('parses HTTPS and SSH GitHub remote URLs', () => {
    expect(parseGithubOwnerRepo('https://github.com/groovybronx/Vibe-Guard.git')).toEqual({
      owner: 'groovybronx',
      repo: 'Vibe-Guard',
    });
    expect(parseGithubOwnerRepo('git@github.com:groovybronx/Vibe-Guard.git')).toEqual({
      owner: 'groovybronx',
      repo: 'Vibe-Guard',
    });
    expect(parseGithubOwnerRepo('https://gitlab.com/user/repo.git')).toBeNull();
  });

  it('builds polyglot dependabot.yml including github-actions and stack ecosystems', () => {
    const yaml = buildDependabotConfig([STACK_PROFILES.node, STACK_PROFILES.python]);
    expect(yaml).toContain('package-ecosystem: "github-actions"');
    expect(yaml).toContain('package-ecosystem: "npm"');
    expect(yaml).toContain('package-ecosystem: "pip"');

    const genericYaml = buildDependabotConfig([STACK_PROFILES.generic]);
    expect(genericYaml).toContain('package-ecosystem: "github-actions"');
    expect(genericYaml).not.toContain('package-ecosystem: "npm"');
  });

  it('enables all 5 protections on public repositories and keeps ruleset idempotent', async () => {
    let rulesets: Array<{ name: string }> = [];
    const calls: string[] = [];

    const transport: GithubApiTransport = {
      async request(method, endpoint, body) {
        calls.push(`${method} ${endpoint}`);
        if (method === 'GET' && endpoint.endsWith('/rulesets')) {
          return { status: 200, ok: true, bodyText: JSON.stringify(rulesets) };
        }
        if (method === 'POST' && endpoint.endsWith('/rulesets')) {
          expect(body?.rules).toEqual([{ type: 'non_fast_forward' }, { type: 'deletion' }]);
          rulesets = [{ name: String(body?.name ?? '') }];
          return { status: 201, ok: true, bodyText: '{}' };
        }
        return { status: 204, ok: true, bodyText: '' };
      },
    };

    const first = await configureGithubRepoSecurity({ owner: 'alice', repo: 'app' }, transport);
    expect(first.results.every((r) => r.status === 'enabled')).toBe(true);

    const second = await configureGithubRepoSecurity({ owner: 'alice', repo: 'app' }, transport);
    const rulesetResult = second.results.find((r) => r.feature === 'defaultBranchRuleset');
    expect(rulesetResult?.status).toBe('already-enabled');
    expect(calls.filter((c) => c.startsWith('POST '))).toHaveLength(1);
  });

  it('handles GitHub Free private repository 403 limits gracefully without throwing', async () => {
    const transport: GithubApiTransport = {
      async request(method, endpoint) {
        if (
          endpoint.endsWith('/vulnerability-alerts') ||
          endpoint.endsWith('/automated-security-fixes')
        ) {
          return { status: 204, ok: true, bodyText: '' };
        }
        if (method === 'PATCH' || endpoint.endsWith('/rulesets')) {
          return { status: 403, ok: false, bodyText: 'Upgrade to GitHub Pro' };
        }
        return { status: 200, ok: true, bodyText: '{}' };
      },
    };

    const report = await configureGithubRepoSecurity(
      { owner: 'alice', repo: 'private-app' },
      transport,
    );
    const byFeature = Object.fromEntries(report.results.map((r) => [r.feature, r.status]));

    expect(byFeature.dependabotAlerts).toBe('enabled');
    expect(byFeature.dependabotSecurityUpdates).toBe('enabled');
    expect(byFeature.secretScanningAndPushProtection).toBe('skipped-plan-limit');
    expect(byFeature.codeqlDefaultSetup).toBe('skipped-plan-limit');
    expect(byFeature.defaultBranchRuleset).toBe('skipped-plan-limit');
  });
});
