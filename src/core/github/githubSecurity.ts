import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { StackProfile } from '../stacks/stackRegistry';

export interface GithubRepoTarget {
  owner: string;
  repo: string;
}

export interface GithubApiResponse {
  status: number;
  ok: boolean;
  bodyText: string;
}

export interface GithubApiTransport {
  request(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    endpoint: string,
    body?: Record<string, unknown>,
  ): Promise<GithubApiResponse>;
}

export type SecurityFeatureName =
  | 'secretScanningAndPushProtection'
  | 'dependabotAlerts'
  | 'dependabotSecurityUpdates'
  | 'codeqlDefaultSetup'
  | 'defaultBranchRuleset';

export type SecurityFeatureStatus = 'enabled' | 'already-enabled' | 'skipped-plan-limit' | 'failed';

export interface SecurityFeatureResult {
  feature: SecurityFeatureName;
  status: SecurityFeatureStatus;
  detail: string;
}

export interface GithubSecurityReport {
  target: GithubRepoTarget;
  results: SecurityFeatureResult[];
}

export interface WriteDependabotResult {
  written: boolean;
  alreadyExists: boolean;
  filePath: string;
}

const RULESET_NAME = 'VibeGuard: Protect default branch';

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts `{ owner, repo }` from a GitHub HTTPS or SSH remote URL.
 */
export function parseGithubOwnerRepo(remoteUrl: string): GithubRepoTarget | null {
  const trimmed = remoteUrl.trim();
  const match = /(?:github\.com[:/])([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i.exec(
    trimmed,
  );
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return {
    owner: match[1],
    repo: match[2],
  };
}

/**
 * Generates `.github/dependabot.yml` covering `github-actions` plus all detected stack ecosystems.
 */
export function buildDependabotConfig(stacks: readonly StackProfile[]): string {
  const ecosystems = new Set<string>();
  for (const stack of stacks) {
    if (stack.dependabotEcosystem) {
      ecosystems.add(stack.dependabotEcosystem);
    }
  }

  const lines: string[] = [
    '# Managed by VibeGuard — automated dependency & GitHub Actions security updates',
    'version: 2',
    'updates:',
    '  - package-ecosystem: "github-actions"',
    '    directory: "/"',
    '    schedule:',
    '      interval: "weekly"',
    '    open-pull-requests-limit: 10',
  ];

  for (const eco of ecosystems) {
    lines.push(
      '',
      `  - package-ecosystem: "${eco}"`,
      '    directory: "/"',
      '    schedule:',
      '      interval: "weekly"',
      '    open-pull-requests-limit: 10',
    );
  }

  lines.push('');
  return lines.join('\n');
}

/**
 * Checks whether `.github/dependabot.yml` or `.github/dependabot.yaml` already exists.
 */
export async function hasDependabotConfig(workspaceRoot: string): Promise<boolean> {
  const [yml, yaml] = await Promise.all([
    fileExists(path.join(workspaceRoot, '.github', 'dependabot.yml')),
    fileExists(path.join(workspaceRoot, '.github', 'dependabot.yaml')),
  ]);
  return yml || yaml;
}

/**
 * Writes `.github/dependabot.yml` for detected stacks unless already present (or `overwrite` is true).
 */
export async function writeDependabotConfig(
  workspaceRoot: string,
  stacks: readonly StackProfile[],
  overwrite = false,
): Promise<WriteDependabotResult> {
  const githubDir = path.join(workspaceRoot, '.github');
  const filePath = path.join(githubDir, 'dependabot.yml');
  const exists = await hasDependabotConfig(workspaceRoot);

  if (exists && !overwrite) {
    return { written: false, alreadyExists: true, filePath };
  }

  await mkdir(githubDir, { recursive: true });
  await writeFile(filePath, buildDependabotConfig(stacks), 'utf8');
  return { written: true, alreadyExists: exists, filePath };
}

function classifyPlanOrFailure(
  feature: SecurityFeatureName,
  res: GithubApiResponse,
): SecurityFeatureResult {
  if (res.ok) {
    return { feature, status: 'enabled', detail: `HTTP ${res.status}` };
  }
  if (res.status === 403 || res.status === 422 || res.status === 404) {
    return {
      feature,
      status: 'skipped-plan-limit',
      detail: `HTTP ${res.status} (unavailable on current GitHub plan/visibility)`,
    };
  }
  return {
    feature,
    status: 'failed',
    detail: `HTTP ${res.status}: ${res.bodyText.slice(0, 200)}`,
  };
}

/**
 * Configures GitHub repository native security protections:
 * - Secret Scanning + Push Protection
 * - Dependabot Vulnerability Alerts
 * - Dependabot Automated Security Updates
 * - CodeQL Default Setup
 * - Default Branch Ruleset (`non_fast_forward` + `deletion`, solo-builder friendly)
 */
export async function configureGithubRepoSecurity(
  target: GithubRepoTarget,
  transport: GithubApiTransport,
): Promise<GithubSecurityReport> {
  const baseRepo = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
  const results: SecurityFeatureResult[] = [];

  // 1. Secret Scanning & Push Protection
  try {
    const res = await transport.request('PATCH', baseRepo, {
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    });
    results.push(classifyPlanOrFailure('secretScanningAndPushProtection', res));
  } catch (error: unknown) {
    results.push({
      feature: 'secretScanningAndPushProtection',
      status: 'failed',
      detail: String(error),
    });
  }

  // 2. Dependabot Vulnerability Alerts
  try {
    const res = await transport.request('PUT', `${baseRepo}/vulnerability-alerts`);
    results.push(classifyPlanOrFailure('dependabotAlerts', res));
  } catch (error: unknown) {
    results.push({
      feature: 'dependabotAlerts',
      status: 'failed',
      detail: String(error),
    });
  }

  // 3. Dependabot Automated Security Fixes
  try {
    const res = await transport.request('PUT', `${baseRepo}/automated-security-fixes`);
    results.push(classifyPlanOrFailure('dependabotSecurityUpdates', res));
  } catch (error: unknown) {
    results.push({
      feature: 'dependabotSecurityUpdates',
      status: 'failed',
      detail: String(error),
    });
  }

  // 4. CodeQL Default Setup
  try {
    const res = await transport.request('PATCH', `${baseRepo}/code-scanning/default-setup`, {
      state: 'configured',
    });
    results.push(classifyPlanOrFailure('codeqlDefaultSetup', res));
  } catch (error: unknown) {
    results.push({
      feature: 'codeqlDefaultSetup',
      status: 'failed',
      detail: String(error),
    });
  }

  // 5. Default Branch Ruleset (non_fast_forward + deletion, no forced PR review for solo builders)
  try {
    const listRes = await transport.request('GET', `${baseRepo}/rulesets`);
    if (listRes.status === 403 || listRes.status === 404) {
      results.push({
        feature: 'defaultBranchRuleset',
        status: 'skipped-plan-limit',
        detail: `HTTP ${listRes.status} (Rulesets require public repo or GitHub Pro/Team)`,
      });
    } else if (!listRes.ok) {
      results.push({
        feature: 'defaultBranchRuleset',
        status: 'failed',
        detail: `HTTP ${listRes.status}: ${listRes.bodyText.slice(0, 200)}`,
      });
    } else {
      let alreadyExists = false;
      try {
        const parsed: unknown = JSON.parse(listRes.bodyText);
        if (Array.isArray(parsed)) {
          alreadyExists = parsed.some(
            (item) =>
              item &&
              typeof item === 'object' &&
              (item as { name?: unknown }).name === RULESET_NAME,
          );
        }
      } catch {
        alreadyExists = false;
      }

      if (alreadyExists) {
        results.push({
          feature: 'defaultBranchRuleset',
          status: 'already-enabled',
          detail: RULESET_NAME,
        });
      } else {
        const createRes = await transport.request('POST', `${baseRepo}/rulesets`, {
          name: RULESET_NAME,
          target: 'branch',
          enforcement: 'active',
          conditions: {
            ref_name: {
              include: ['~DEFAULT_BRANCH'],
              exclude: [],
            },
          },
          rules: [{ type: 'non_fast_forward' }, { type: 'deletion' }],
        });
        results.push(classifyPlanOrFailure('defaultBranchRuleset', createRes));
      }
    }
  } catch (error: unknown) {
    results.push({
      feature: 'defaultBranchRuleset',
      status: 'failed',
      detail: String(error),
    });
  }

  return { target, results };
}

/**
 * Creates a GitHub REST API transport backed by an IDE OAuth/PAT token via `fetch`.
 */
export function createFetchGithubTransport(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): GithubApiTransport {
  return {
    async request(method, endpoint, body) {
      const response = await fetchImpl(`https://api.github.com${endpoint}`, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'VibeGuard-Extension',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
      const bodyText = await response.text();
      return {
        status: response.status,
        ok: response.ok,
        bodyText,
      };
    },
  };
}

/**
 * Creates a GitHub REST API transport backed by the authenticated `gh api` CLI.
 */
export function createGhCliTransport(workspaceRoot: string): GithubApiTransport {
  return {
    request(method, endpoint, body) {
      return new Promise((resolve) => {
        const args = [
          'api',
          '--method',
          method,
          '-i',
          '-H',
          'Accept: application/vnd.github+json',
          '-H',
          'X-GitHub-Api-Version: 2022-11-28',
          endpoint,
        ];
        if (body) {
          args.push('--input', '-');
        }

        const child = spawn('gh', args, { cwd: workspaceRoot });
        let stdout = '';
        let stderr = '';

        const timer = setTimeout(() => {
          child.kill();
          resolve({ status: 0, ok: false, bodyText: 'gh api timeout' });
        }, 12_000);

        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });

        child.on('error', (err) => {
          clearTimeout(timer);
          resolve({ status: 0, ok: false, bodyText: err.message });
        });

        child.on('close', (code) => {
          clearTimeout(timer);
          const statusMatch = /^HTTP\/[\d.]+\s+(\d{3})/m.exec(stdout);
          const status = statusMatch?.[1]
            ? Number.parseInt(statusMatch[1], 10)
            : code === 0
              ? 200
              : 0;
          const splitIdx = stdout.search(/\r?\n\r?\n/);
          const bodyText = splitIdx >= 0 ? stdout.slice(splitIdx).trim() : stderr.trim() || stdout;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            bodyText,
          });
        });

        if (body) {
          child.stdin.write(JSON.stringify(body));
        }
        child.stdin.end();
      });
    },
  };
}
