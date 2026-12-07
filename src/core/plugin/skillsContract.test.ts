import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SKILLS_DIR = path.resolve(__dirname, '../../../plugin/skills');

interface SkillFrontmatter {
  name: string;
  description: string;
}

function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match?.[1]) {
    throw new Error('Missing YAML frontmatter block');
  }
  const block = match[1];
  const nameMatch = /^name:\s*(.+)$/m.exec(block);
  const hasDescription = /^description:\s*\S+/m.test(block);
  const name = nameMatch?.[1]?.trim() ?? '';
  if (!name || !hasDescription) {
    throw new Error('Frontmatter must define non-empty name and description');
  }
  return { name, description: block };
}

function assertBalancedFences(content: string, skillName: string): void {
  const lines = content.split(/\r?\n/);
  let activeOuterLength = 0;
  let activeInnerLength = 0;

  for (const line of lines) {
    const fenceMatch = /^(`{3,})(.*)$/.exec(line.trim());
    if (!fenceMatch?.[1]) {
      continue;
    }

    const fenceLen = fenceMatch[1].length;
    const infoString = fenceMatch[2] ?? '';

    if (activeOuterLength === 0) {
      activeOuterLength = fenceLen;
      continue;
    }

    if (activeInnerLength > 0) {
      if (fenceLen >= activeInnerLength && infoString === '') {
        activeInnerLength = 0;
      }
      continue;
    }

    if (fenceLen >= activeOuterLength && infoString === '') {
      activeOuterLength = 0;
    } else {
      activeInnerLength = fenceLen;
    }
  }

  expect(activeInnerLength, `${skillName}: unclosed inner code fence`).toBe(0);
  expect(activeOuterLength, `${skillName}: unclosed outer code fence`).toBe(0);
}

describe('plugin skills contract (F05)', () => {
  it('all plugin skills have valid frontmatter and balanced Markdown code fences', async () => {
    const entries = await readdir(SKILLS_DIR, { withFileTypes: true });
    const skillDirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

    expect(skillDirs.length).toBeGreaterThanOrEqual(4);

    for (const dirName of skillDirs) {
      const skillPath = path.join(SKILLS_DIR, dirName, 'SKILL.md');
      const content = await readFile(skillPath, 'utf8');
      const frontmatter = parseSkillFrontmatter(content);
      expect(frontmatter.name).toBe(dirName);
      assertBalancedFences(content, dirName);
    }
  });

  it('vibeguard-git-flow covers branching, Conventional Commits, Squash & Merge, security review trigger, and post-merge resync', async () => {
    const content = await readFile(path.join(SKILLS_DIR, 'vibeguard-git-flow', 'SKILL.md'), 'utf8');

    for (const prefix of ['feat/', 'fix/', 'debug/', 'refactor/', 'docs/', 'chore/']) {
      expect(content).toContain(prefix);
    }

    expect(content).toContain('Conventional Commits');
    expect(content).toContain('BREAKING CHANGE:');
    expect(content).toContain('Lefthook');
    expect(content).toContain('vibeguard-security-review');
    expect(content).toContain('Squash & Merge');
    expect(content).toContain('git branch -d');
    expect(content).toContain('git fetch --prune');
  });

  it('vibeguard-security-review covers all 5 audit domains, severity triage, evidence rules, and report format', async () => {
    const content = await readFile(
      path.join(SKILLS_DIR, 'vibeguard-security-review', 'SKILL.md'),
      'utf8',
    );

    for (const severity of ['CRITICAL', 'HIGH', 'MEDIUM', 'INFO']) {
      expect(content).toContain(severity);
    }

    for (const domain of [
      'AuthN / AuthZ & IDOR',
      'BaaS & Database Security',
      'Input Validation & Boundary Safety',
      'Webhooks & Payments',
      'Client Exposure, Logs & Cost Controls',
    ]) {
      expect(content).toContain(domain);
    }

    expect(content).toContain('file:line');
    expect(content).toContain('Exploit Scenario');
    expect(content).toContain('Checked & Passed');
    expect(content).toContain('vibeguard-git-flow');
  });
});
