import * as path from 'node:path';
import type { DiagnosticFinding } from '../types';
import { ACTIVE_RULES, type RadarRule } from './rules';

const JS_TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);
const ALL_SUPPORTED_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.py']);
const IGNORED_DIRECTORIES = new Set(['node_modules', '.git', 'dist', '.next', 'build', 'coverage']);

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
  if (baseName.startsWith('.env')) {
    return true;
  }

  const ext = path.posix.extname(baseName).toLowerCase();
  return ALL_SUPPORTED_EXTENSIONS.has(ext);
}

function isJsOrTsFile(filePath: string): boolean {
  const ext = path.posix.extname(filePath.replace(/\\/g, '/')).toLowerCase();
  return JS_TS_EXTENSIONS.has(ext);
}

/**
 * Runs local static analysis rules asynchronously on a single document.
 * Designed to stay well below the 150 ms per-file budget with zero network calls.
 */
export async function analyzeDocument(
  filePath: string,
  content: string,
  rules: readonly RadarRule[] = ACTIVE_RULES,
): Promise<DiagnosticFinding[]> {
  if (!isSupportedRadarFile(filePath) || content.trim().length === 0) {
    return [];
  }

  const jsTs = isJsOrTsFile(filePath);
  const findings: DiagnosticFinding[] = [];

  for (const rule of rules) {
    // Skip JS/TS AST rules for `.py` and `.env*` files
    if (!jsTs && rule.name !== 'checkSecrets') {
      continue;
    }

    try {
      const ruleFindings = rule({ filePath, content });
      findings.push(...ruleFindings);
    } catch {
      // Isolate individual rule failures so analysis never crashes
    }
  }

  return findings;
}
