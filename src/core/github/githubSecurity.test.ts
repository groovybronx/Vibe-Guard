import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import {
  buildDependabotConfig,
  configureGithubRepoSecurity,
  type GithubApiTransport,
  parseGhCliHttpOutput,
  parseGithubOwnerRepo,
} from './githubSecurity';

describe('githubSecurity', () => {
  it('parses HTTPS and SSH GitHub remote URLs and rejects lookalike hosts', () => {
    expect(parseGithubOwnerRepo('https://github.com/groovybronx/Vibe-Guard.git')).toEqual({
      owner: 'groovybronx',
      repo: 'Vibe-Guard',
    });
    expect(parseGithubOwnerRepo('git@github.com:groovybronx/Vibe-Guard.git')).toEqual({
      owner: 'groovybronx',
      repo: 'Vibe-Guard',
    });
    expect(parseGithubOwnerRepo('https://gitlab.com/user/repo.git')).toBeNull();
    expect(parseGithubOwnerRepo('https://evil-github.com/user/repo.git')).toBeNull();
    expect(parseGithubOwnerRepo('https://attacker.com/github.com/user/repo.git')).toBeNull();
    expect(parseGithubOwnerRepo('https://github.com/../etc')).toBeNull();
  });

  it('parses final HTTP status and body across gh api redirect response blocks', () => {
    const redirected = [
      'HTTP/1.1 301 Moved Permanently',
      'Location: https://api.github.com/repositories/123',
      '',
      'HTTP/2 200 ',
      'Content-Type: application/json',
      '',
      '{"id":123,"ok":true}',
    ].join('\r\n');

    expect(parseGhCliHttpOutput(redirected, '', 0)).toEqual({
      status: 200,
      ok: true,
      bodyText: '{"id":123,"ok":true}',
    });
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

  it('paginates rulesets and reports malformed rulesets JSON instead of creating duplicates', async () => {
    let postCalls = 0;
    const pagedTransport: GithubApiTransport = {
      async request(method, endpoint) {
        if (method === 'GET' && endpoint.endsWith('/rulesets')) {
          const page1 = Array.from({ length: 30 }, (_, idx) => ({ name: `other-${idx}` }));
          return { status: 200, ok: true, bodyText: JSON.stringify(page1) };
        }
        if (method === 'GET' && endpoint.includes('/rulesets?page=2')) {
          return {
            status: 200,
            ok: true,
            bodyText: JSON.stringify([{ name: 'VibeGuard: Protect default branch' }]),
          };
        }
        if (method === 'POST') {
          postCalls += 1;
        }
        return { status: 204, ok: true, bodyText: '' };
      },
    };

    const pagedReport = await configureGithubRepoSecurity(
      { owner: 'alice', repo: 'many-rulesets' },
      pagedTransport,
    );
    expect(pagedReport.results.find((r) => r.feature === 'defaultBranchRuleset')?.status).toBe(
      'already-enabled',
    );
    expect(postCalls).toBe(0);

    const badJsonTransport: GithubApiTransport = {
      async request(method, endpoint) {
        if (method === 'GET' && endpoint.endsWith('/rulesets')) {
          return { status: 200, ok: true, bodyText: '{broken json' };
        }
        if (method === 'POST') {
          postCalls += 1;
        }
        return { status: 204, ok: true, bodyText: '' };
      },
    };

    const badJsonReport = await configureGithubRepoSecurity(
      { owner: 'alice', repo: 'bad-json' },
      badJsonTransport,
    );
    expect(badJsonReport.results.find((r) => r.feature === 'defaultBranchRuleset')?.status).toBe(
      'failed',
    );
    expect(postCalls).toBe(0);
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
