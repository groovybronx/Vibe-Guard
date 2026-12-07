import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import type { DiagnosticFinding } from '../types';
import { ACTIVE_RULES, type RadarRule } from './rules';

export interface RadarRuleErrorInfo {
  filePath: string;
  error: Error;
}

export interface AnalyzeDocumentOptions {
  onRuleError?: (info: RadarRuleErrorInfo) => void;
}

interface NodeFsError {
  code?: string;
}

const JS_TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const IGNORED_DIRECTORIES = new Set(['node_modules', '.git', 'dist', '.next', 'build', 'coverage']);
const SKIPPABLE_WALK_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);

/**
 * Checks whether a file path is eligible for local Radar static analysis.
 */
export function isSupportedRadarFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => IGNORED_DIRECTORIES.has(seg))) {
    return false;
  }

  const baseName = path.posix.basename(normalized);
  const ext = path.posix.extname(baseName).toLowerCase();
  return JS_TS_EXTENSIONS.has(ext);
}

/**
 * Runs local static analysis rules asynchronously on a single document.
 * Designed to stay well below the 150 ms per-file budget with zero network calls.
 * Isolates individual rule failures while surfacing them via `options.onRuleError` or stderr.
 */
export async function analyzeDocument(
  filePath: string,
  content: string,
  rules: readonly RadarRule[] = ACTIVE_RULES,
  options?: AnalyzeDocumentOptions,
): Promise<DiagnosticFinding[]> {
  if (!isSupportedRadarFile(filePath) || content.trim().length === 0) {
    return [];
  }

  const findings: DiagnosticFinding[] = [];

  for (const rule of rules) {
    try {
      const ruleFindings = rule({ filePath, content });
      findings.push(...ruleFindings);
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      if (options?.onRuleError) {
        try {
          options.onRuleError({ filePath, error: normalized });
        } catch (callbackError) {
          const cbMsg =
            callbackError instanceof Error ? callbackError.message : String(callbackError);
          process.stderr.write(
            `[VibeGuard Radar] onRuleError callback failed on ${filePath}: ${cbMsg} (original: ${normalized.message})\n`,
          );
        }
      } else {
        process.stderr.write(
          `[VibeGuard Radar] Rule failed on ${filePath}: ${normalized.message}\n`,
        );
      }
    }
  }

  return findings;
}

/**
 * Recursively collects workspace-relative file paths eligible for Radar static analysis,
 * skipping ignored build/dependency directories and unreadable/vanishing subdirectories.
 */
export async function collectWorkspaceRadarFiles(workspaceRoot: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeFsError).code;
      if (code && SKIPPABLE_WALK_ERROR_CODES.has(code)) {
        if (code === 'EACCES' || code === 'EPERM') {
          process.stderr.write(
            `[VibeGuard Radar] Skipping unreadable directory (${code}): ${dir}\n`,
          );
        }
        return;
      }
      throw error;
    }

    for (const entry of entries) {
      if (IGNORED_DIRECTORIES.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
        if (isSupportedRadarFile(rel)) {
          results.push(rel);
        }
      }
    }
  }

  await walk(workspaceRoot);
  results.sort((a, b) => a.localeCompare(b));
  return results;
}
