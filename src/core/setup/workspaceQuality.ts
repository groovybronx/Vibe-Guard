import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileExists, readFileIfExists, stripJsonc } from '../fs/fsHelpers';
import type { StackProfile } from '../stacks/stackRegistry';
import { type GitignoreFetchOptions, writePolyglotGitignore } from './gitignoreGenerator';

export interface JsonMergeResult {
  nextContent: string;
  changed: boolean;
  parseError?: string;
}

export interface ExtensionsMergeResult extends JsonMergeResult {
  added: string[];
}

export interface WorkspaceQualityResult {
  touchedFiles: string[];
  addedExtensions: string[];
  gitignoreTemplatesUsed: string[];
  usedOfflineFallback: boolean;
  warnings: string[];
}

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
interface JsonObject {
  [key: string]: JsonValue;
}

const DEFAULT_VSCODE_SETTINGS: Record<string, JsonPrimitive> = {
  'editor.formatOnSave': true,
  'files.eol': '\n',
  'files.trimTrailingWhitespace': true,
  'files.insertFinalNewline': true,
};

function parseJsoncObject(
  raw: string,
  fileLabel: string,
): { ok: true; value: JsonObject } | { ok: false; error: string } {
  try {
    const parsed: JsonValue = JSON.parse(stripJsonc(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: `${fileLabel} is not a JSON object.` };
    }
    return { ok: true, value: { ...parsed } };
  } catch (error) {
    return {
      ok: false,
      error: `Unable to parse ${fileLabel}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Builds a universal `.editorconfig` tailored with stack-specific indentation overrides.
 */
export function buildEditorConfig(stacks: readonly StackProfile[]): string {
  const stackIds = new Set(stacks.map((s) => s.id));
  const lines: string[] = [
    '# VibeGuard universal EditorConfig',
    'root = true',
    '',
    '[*]',
    'charset = utf-8',
    'end_of_line = lf',
    'insert_final_newline = true',
    'trim_trailing_whitespace = true',
    'indent_style = space',
    'indent_size = 2',
    '',
    '[*.md]',
    'trim_trailing_whitespace = false',
  ];

  const fourSpaceGlobs: string[] = [];
  if (stackIds.has('python')) {
    fourSpaceGlobs.push('py');
  }
  if (stackIds.has('rust')) {
    fourSpaceGlobs.push('rs');
  }
  if (stackIds.has('java')) {
    fourSpaceGlobs.push('java', 'kt');
  }
  if (stackIds.has('dotnet')) {
    fourSpaceGlobs.push('cs');
  }
  if (stackIds.has('php')) {
    fourSpaceGlobs.push('php');
  }

  if (fourSpaceGlobs.length > 0) {
    const glob =
      fourSpaceGlobs.length === 1 ? `*.${fourSpaceGlobs[0]}` : `*.{${fourSpaceGlobs.join(',')}}`;
    lines.push('', `[${glob}]`, 'indent_size = 4');
  }

  if (stackIds.has('go')) {
    lines.push('', '[*.go]', 'indent_style = tab');
  }

  lines.push('', '[Makefile]', 'indent_style = tab', '');
  return lines.join('\n');
}

/**
 * Non-destructively merges `formatOnSave` and LF/whitespace defaults into `.vscode/settings.json`.
 * Supports JSONC (comments and trailing commas) and refuses to overwrite malformed JSON.
 */
export function mergeVscodeSettings(existingJson: string | null): JsonMergeResult {
  let currentObj: JsonObject = {};

  if (existingJson !== null && existingJson.trim().length > 0) {
    const parsed = parseJsoncObject(existingJson, '.vscode/settings.json');
    if (!parsed.ok) {
      return {
        nextContent: existingJson,
        changed: false,
        parseError: parsed.error,
      };
    }
    currentObj = parsed.value;
  }

  let changed = false;
  for (const [key, defaultValue] of Object.entries(DEFAULT_VSCODE_SETTINGS)) {
    if (!(key in currentObj)) {
      currentObj[key] = defaultValue;
      changed = true;
    }
  }

  const nextContent = changed
    ? `${JSON.stringify(currentObj, null, 2)}\n`
    : (existingJson ?? `${JSON.stringify(currentObj, null, 2)}\n`);

  return { nextContent, changed };
}

/**
 * Non-destructively merges EditorConfig + stack-specific recommended extensions into `.vscode/extensions.json`.
 * Supports JSONC (comments and trailing commas).
 */
export function mergeVscodeExtensions(
  existingJson: string | null,
  stacks: readonly StackProfile[],
): ExtensionsMergeResult {
  let currentObj: JsonObject = {};

  if (existingJson !== null && existingJson.trim().length > 0) {
    const parsed = parseJsoncObject(existingJson, '.vscode/extensions.json');
    if (!parsed.ok) {
      return {
        nextContent: existingJson,
        added: [],
        changed: false,
        parseError: parsed.error,
      };
    }
    currentObj = parsed.value;
  }

  const existingRecs = Array.isArray(currentObj.recommendations)
    ? currentObj.recommendations.filter((item): item is string => typeof item === 'string')
    : [];
  const recSet = new Set(existingRecs);

  const desired = ['editorconfig.editorconfig'];
  for (const stack of stacks) {
    for (const ext of stack.vscodeExtensions) {
      desired.push(ext);
    }
  }

  const added: string[] = [];
  for (const extId of desired) {
    if (!recSet.has(extId)) {
      recSet.add(extId);
      existingRecs.push(extId);
      added.push(extId);
    }
  }

  const changed = added.length > 0 || !Array.isArray(currentObj.recommendations);
  if (changed) {
    currentObj.recommendations = existingRecs;
  }

  const nextContent = changed
    ? `${JSON.stringify(currentObj, null, 2)}\n`
    : (existingJson ?? `${JSON.stringify(currentObj, null, 2)}\n`);

  return { nextContent, added, changed };
}

/**
 * Checks whether the workspace already has a `.editorconfig` baseline.
 */
export async function hasWorkspaceQualityBaseline(workspaceRoot: string): Promise<boolean> {
  return fileExists(path.join(workspaceRoot, '.editorconfig'));
}

/**
 * Applies `.editorconfig`, `.vscode/settings.json`, `.vscode/extensions.json`,
 * and polyglot `.gitignore` idempotently.
 */
export async function applyWorkspaceQualityBaseline(
  workspaceRoot: string,
  stacks: readonly StackProfile[],
  options?: GitignoreFetchOptions,
): Promise<WorkspaceQualityResult> {
  const touchedFiles: string[] = [];
  const warnings: string[] = [];

  // 1. .editorconfig
  const editorConfigPath = path.join(workspaceRoot, '.editorconfig');
  if (!(await fileExists(editorConfigPath))) {
    await writeFile(editorConfigPath, buildEditorConfig(stacks), 'utf8');
    touchedFiles.push('.editorconfig');
  }

  // 2. .vscode/settings.json & .vscode/extensions.json
  const vscodeDir = path.join(workspaceRoot, '.vscode');
  const settingsPath = path.join(vscodeDir, 'settings.json');
  const extensionsPath = path.join(vscodeDir, 'extensions.json');

  const existingSettings = await readFileIfExists(settingsPath);
  const settingsMerge = mergeVscodeSettings(existingSettings);
  if (settingsMerge.parseError) {
    warnings.push(settingsMerge.parseError);
  } else if (settingsMerge.changed) {
    await mkdir(vscodeDir, { recursive: true });
    await writeFile(settingsPath, settingsMerge.nextContent, 'utf8');
    touchedFiles.push('.vscode/settings.json');
  }

  const existingExtensions = await readFileIfExists(extensionsPath);
  const extensionsMerge = mergeVscodeExtensions(existingExtensions, stacks);
  if (extensionsMerge.parseError) {
    warnings.push(extensionsMerge.parseError);
  } else if (extensionsMerge.changed) {
    await mkdir(vscodeDir, { recursive: true });
    await writeFile(extensionsPath, extensionsMerge.nextContent, 'utf8');
    touchedFiles.push('.vscode/extensions.json');
  }

  // 3. Polyglot .gitignore (GitHub API + offline fallback)
  const gitignoreResult = await writePolyglotGitignore(workspaceRoot, stacks, options);
  if (gitignoreResult.changed) {
    touchedFiles.push('.gitignore');
  }
  warnings.push(...gitignoreResult.warnings);

  return {
    touchedFiles,
    addedExtensions: extensionsMerge.added,
    gitignoreTemplatesUsed: gitignoreResult.templatesUsed,
    usedOfflineFallback: gitignoreResult.usedOfflineFallback,
    warnings,
  };
}
