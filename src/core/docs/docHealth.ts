import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { isEnoentError, readFileIfExists } from '../fs/fsHelpers';
import { GitClient } from '../git/gitClient';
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
  structureWarnings?: string[];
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
  activePlanPath?: string | null;
  structureWarningsCount?: number;
}

const HEADING_REGEX = /^#{2,3}\s+(.+)$/;
const CHECKBOX_REGEX = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/;
const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})/;
const DATED_PLAN_DIR_REGEX = /^(\d{8})(?:-|$)/;

function stripFencedCodeBlocks(markdown: string): string[] {
  const result: string[] = [];
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (activeFenceChar !== null) {
      const closingRegex = new RegExp(`^${activeFenceChar}{${activeFenceLength},}\\s*$`);
      if (closingRegex.test(trimmed)) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_REGEX.exec(rawLine);
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1];
      activeFenceChar = marker[0] === '~' ? '~' : '`';
      activeFenceLength = marker.length;
      continue;
    }

    result.push(rawLine);
  }

  return result;
}

/**
 * Parses `PRD.md` headings and Markdown checkboxes (`- [ ]` / `- [x]`)
 * into structured milestone progress and the next pending task,
 * ignoring headings and checkboxes inside fenced code blocks.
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

  for (const rawLine of stripFencedCodeBlocks(markdown)) {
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

const SECTION_HEADING_REGEX = /^##\s+\S/;
const STRUCTURED_DOC_FILES = new Set<TrackedDocFileName>([
  'PRD.md',
  'ARCHITECTURE.md',
  'README.md',
  'AGENTS.md',
]);

/**
 * Validates the structural completeness of a tracked documentation file when its status is `ready`.
 */
export function validateDocStructure(
  fileName: TrackedDocFileName,
  content: string | null,
): string[] {
  if (content === null || evaluateDocContentStatus(content) !== 'ready') {
    return [];
  }
  const warnings: string[] = [];
  if (STRUCTURED_DOC_FILES.has(fileName)) {
    const hasSectionHeading = stripFencedCodeBlocks(content).some((line) =>
      SECTION_HEADING_REGEX.test(line),
    );
    if (!hasSectionHeading) {
      warnings.push('missing-section-headings');
    }
  }
  return warnings;
}

function comparePlanDirNames(a: string, b: string): number {
  const dateA = DATED_PLAN_DIR_REGEX.exec(a)?.[1] ?? null;
  const dateB = DATED_PLAN_DIR_REGEX.exec(b)?.[1] ?? null;

  if (dateA !== null && dateB !== null) {
    if (dateA !== dateB) {
      return dateB.localeCompare(dateA);
    }
    return b.localeCompare(a);
  }
  if (dateA !== null) {
    return -1;
  }
  if (dateB !== null) {
    return 1;
  }
  return b.localeCompare(a);
}

async function findActivePlan(
  workspaceRoot: string,
): Promise<{ relativePath: string; progress: PrdProgress } | null> {
  const planRoot = path.join(workspaceRoot, 'docs', 'plan');
  let entries;
  try {
    entries = await readdir(planRoot, { withFileTypes: true });
  } catch (error) {
    if (isEnoentError(error as Error)) {
      return null;
    }
    throw error;
  }

  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(comparePlanDirNames);

  let latestPlan: { relativePath: string; progress: PrdProgress } | null = null;

  for (const dirName of dirs) {
    const planFilePath = path.join(planRoot, dirName, 'plan.md');
    const content = await readFileIfExists(planFilePath);
    if (content === null) {
      continue;
    }
    const relativePath = `docs/plan/${dirName}/plan.md`;
    const progress = parsePrdProgress(content);
    if (latestPlan === null) {
      latestPlan = { relativePath, progress };
    }
    if (progress.total > 0 && progress.done < progress.total) {
      return { relativePath, progress };
    }
  }

  return latestPlan;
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

  const [docContents, isGitRepo, hasEditorConfig, hasLefthook, stacks, activePlan] =
    await Promise.all([
      Promise.all(docNames.map((name) => readFileIfExists(path.join(workspaceRoot, name)))),
      new GitClient(workspaceRoot).isRepository(),
      hasWorkspaceQualityBaseline(workspaceRoot),
      hasLefthookConfig(workspaceRoot),
      detectWorkspaceStacks(workspaceRoot),
      findActivePlan(workspaceRoot),
    ]);

  const docs = {} as Record<TrackedDocFileName, DocFileHealth>;
  let structureWarningsCount = 0;
  for (let i = 0; i < docNames.length; i += 1) {
    const fileName = docNames[i]!;
    const content = docContents[i] ?? null;
    const structureWarnings = validateDocStructure(fileName, content);
    structureWarningsCount += structureWarnings.length;
    docs[fileName] = {
      fileName,
      status: evaluateDocContentStatus(content),
      lineCount: content === null ? 0 : content.split(/\r?\n/).length,
      structureWarnings,
    };
  }

  const prdContent = docContents[0] ?? '';
  const prdProgress = activePlan ? activePlan.progress : parsePrdProgress(prdContent);
  const activePlanPath = activePlan ? activePlan.relativePath : null;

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
    activePlanPath,
    structureWarningsCount,
  };
}
