/**
 * Shared domain types for VibeGuard.
 * Kept free of `vscode` imports so core modules (`git/`, `radar/`) remain unit-testable.
 */

export interface TextPosition {
  /** Zero-based line number. */
  line: number;
  /** Zero-based character offset on the line. */
  character: number;
}

export interface TextRange {
  start: TextPosition;
  end: TextPosition;
}

export type FindingSeverity = 'critical' | 'warning';

export interface FixContext {
  filePath: string;
  snippet: string;
  ruleDescription: string;
  suggestedAction?: string;
}

export interface DiagnosticFinding {
  ruleId: string;
  severity: FindingSeverity;
  range: TextRange;
  riskSummary: string;
  impactSummary: string;
  fixContext: FixContext;
}

export type BlastRadiusLevel = 'safe' | 'warning' | 'critical';

export interface BlastRadiusReport {
  level: BlastRadiusLevel;
  changedFiles: number;
  addedLines: number;
  deletedLines: number;
  sensitiveFilesTouched: string[];
  timestamp: number;
}

export interface SnapshotMeta {
  id: string;
  ref: string;
  message: string;
  createdAt: number;
  filesCount: number;
}

export interface BlastRadiusThresholds {
  warnFiles: number;
  criticalFiles: number;
  warnDeletedLines: number;
  criticalDeletedLines: number;
}

export type LanguageSetting = 'auto' | 'en' | 'fr';

export interface AutoSnapshotConfig {
  enabled: boolean;
  cooldownMs: number;
  maxRetained: number;
}

export interface VibeGuardConfig {
  language: LanguageSetting;
  blastRadius: BlastRadiusThresholds;
  sensitivePaths: string[];
  radarDebounceMs: number;
  autoSnapshot: AutoSnapshotConfig;
}

export type ReleaseType = 'node' | 'python' | 'go' | 'rust' | 'php' | 'dart' | 'simple';
