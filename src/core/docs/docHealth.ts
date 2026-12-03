import { access, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { hasLefthookConfig } from '../setup/hooksGuard';
import { hasWorkspaceQualityBaseline } from '../setup/workspaceQuality';
import { type DetectedWorkspaceStacks, detectWorkspaceStacks } from '../stacks/stackRegistry';

export interface PrdMilestone {
  title: string;
  total: number;
  done: number;
  nextPendingTask: string | null;
}

export interface PrdProgress {
  total: number;
  done: number;
  percent: number;
  milestones: PrdMilestone[];
  nextTask: string | null;
}

export type DocStatus = 'missing' | 'skeleton' | 'ready';

export type TrackedDocFileName =
  'PRD.md' | 'ARCHITECTURE.md' | 'README.md' | 'AGENTS.md' | 'CHANGELOG.md';

export interface DocFileHealth {
  fileName: TrackedDocFileName;
  status: DocStatus;
  lineCount: number;
}

export type ProjectPhase =
  'empty-folder' | 'needs-kickoff' | 'needs-setup' | 'in-progress' | 'ready-for-release';

export interface WorkspaceDocHealth {
  phase: ProjectPhase;
  isGitRepo: boolean;
  hasEditorConfig: boolean;
  hasLefthook: boolean;
  stacks: DetectedWorkspaceStacks;
  docs: Record<TrackedDocFileName, DocFileHealth>;
  prdProgress: PrdProgress;
}

const HEADING_REGEX = /^#{2,3}\s+(.+)$/;
const CHECKBOX_REGEX = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/;

/**
 * Parses `PRD.md` headings and Markdown checkboxes (`- [ ]` / `- [x]`)
 * into structured milestone progress and the next pending task.
 */
export function parsePrdProgress(markdown: string): PrdProgress {
  if (!markdown || markdown.trim().length === 0) {
    return { total: 0, done: 0, percent: 0, milestones: [], nextTask: null };
  }

  const milestones: PrdMilestone[] = [];
  let current: PrdMilestone | null = null;
  let total = 0;
  let done = 0;
  let nextTask: string | null = null;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const headingMatch = HEADING_REGEX.exec(rawLine.trim());
    if (headingMatch?.[1]) {
      current = {
        title: headingMatch[1].trim(),
        total: 0,
        done: 0,
        nextPendingTask: null,
      };
      milestones.push(current);
      continue;
    }

    const cbMatch = CHECKBOX_REGEX.exec(rawLine);
    if (cbMatch?.[1] && cbMatch[2]) {
      const isDone = cbMatch[1].toLowerCase() === 'x';
      const taskText = cbMatch[2].trim();

      if (!current) {
        current = { title: 'General', total: 0, done: 0, nextPendingTask: null };
        milestones.push(current);
      }

      current.total += 1;
      total += 1;

      if (isDone) {
        current.done += 1;
        done += 1;
      } else {
        if (current.nextPendingTask === null) {
          current.nextPendingTask = taskText;
        }
        if (nextTask === null) {
          nextTask = taskText;
        }
      }
    }
  }

  const nonEmptyMilestones = milestones.filter((m) => m.total > 0);
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);

  return {
    total,
    done,
    percent,
    milestones: nonEmptyMilestones,
    nextTask,
  };
}

/**
 * Evaluates whether a documentation file is missing, a bare skeleton, or meaningfully populated.
 */
export function evaluateDocContentStatus(content: string | null): DocStatus {
  if (content === null) {
    return 'missing';
  }

  const meaningfulLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && !/^(?:#+\s*)?(?:TODO|TBD|WIP|\.\.\.|<!--.*-->)$/i.test(line),
    );

  const totalChars = meaningfulLines.join('').replace(/\s+/g, '').length;
  if (meaningfulLines.length < 3 || totalChars < 40) {
    return 'skeleton';
  }
  return 'ready';
}

async function readOptionalFile(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Deterministically inspects workspace documentation health, PRD progress,
 * and baseline tooling status without any LLM calls.
 */
export async function inspectWorkspaceDocHealth(
  workspaceRoot: string,
): Promise<WorkspaceDocHealth> {
  const docNames: readonly TrackedDocFileName[] = [
    'PRD.md',
    'ARCHITECTURE.md',
    'README.md',
    'AGENTS.md',
    'CHANGELOG.md',
  ];

  const [docContents, isGitRepo, hasEditorConfig, hasLefthook, stacks] = await Promise.all([
    Promise.all(docNames.map((name) => readOptionalFile(path.join(workspaceRoot, name)))),
    pathExists(path.join(workspaceRoot, '.git')),
    hasWorkspaceQualityBaseline(workspaceRoot),
    hasLefthookConfig(workspaceRoot),
    detectWorkspaceStacks(workspaceRoot),
  ]);

  const docs = {} as Record<TrackedDocFileName, DocFileHealth>;
  for (let i = 0; i < docNames.length; i += 1) {
    const fileName = docNames[i]!;
    const content = docContents[i] ?? null;
    docs[fileName] = {
      fileName,
      status: evaluateDocContentStatus(content),
      lineCount: content === null ? 0 : content.split(/\r?\n/).length,
    };
  }

  const prdContent = docContents[0] ?? '';
  const prdProgress = parsePrdProgress(prdContent);

  let phase: ProjectPhase;
  if (!isGitRepo && docs['PRD.md'].status === 'missing' && stacks.primary.id === 'generic') {
    phase = 'empty-folder';
  } else if (docs['PRD.md'].status !== 'ready') {
    phase = 'needs-kickoff';
  } else if (!isGitRepo || !hasEditorConfig || !hasLefthook) {
    phase = 'needs-setup';
  } else if (prdProgress.total > 0 && prdProgress.done === prdProgress.total) {
    phase = 'ready-for-release';
  } else {
    phase = 'in-progress';
  }

  return {
    phase,
    isGitRepo,
    hasEditorConfig,
    hasLefthook,
    stacks,
    docs,
    prdProgress,
  };
}
