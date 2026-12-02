import * as vscode from 'vscode';
import type { LanguageSetting, VibeGuardConfig } from './types';

export const IGNORED_DIRECTORIES: readonly string[] = [
  'node_modules',
  '.git',
  'dist',
  '.next',
  'build',
  'coverage',
];

export const DEFAULT_CONFIG: VibeGuardConfig = {
  language: 'auto',
  blastRadius: {
    warnFiles: 5,
    criticalFiles: 10,
    warnDeletedLines: 250,
    criticalDeletedLines: 500,
  },
  sensitivePaths: [
    '**/.env*',
    '**/auth/**',
    '**/migrations/**',
    '**/prisma/schema.prisma',
    '**/drizzle/**',
    'package.json',
  ],
  radarDebounceMs: 300,
};

/**
 * Reads the typed VibeGuard configuration from VS Code / Antigravity workspace settings.
 */
export function getConfig(): VibeGuardConfig {
  const cfg = vscode.workspace.getConfiguration('vibeguard');
  const rawLang = cfg.get<string>('language', DEFAULT_CONFIG.language);
  const language: LanguageSetting =
    rawLang === 'en' || rawLang === 'fr' || rawLang === 'auto' ? rawLang : 'auto';

  return {
    language,
    blastRadius: {
      warnFiles: cfg.get<number>('blastRadius.warnFiles', DEFAULT_CONFIG.blastRadius.warnFiles),
      criticalFiles: cfg.get<number>(
        'blastRadius.criticalFiles',
        DEFAULT_CONFIG.blastRadius.criticalFiles,
      ),
      warnDeletedLines: cfg.get<number>(
        'blastRadius.warnDeletedLines',
        DEFAULT_CONFIG.blastRadius.warnDeletedLines,
      ),
      criticalDeletedLines: cfg.get<number>(
        'blastRadius.criticalDeletedLines',
        DEFAULT_CONFIG.blastRadius.criticalDeletedLines,
      ),
    },
    sensitivePaths: cfg.get<string[]>('sensitivePaths', [...DEFAULT_CONFIG.sensitivePaths]),
    radarDebounceMs: cfg.get<number>('radar.debounceMs', DEFAULT_CONFIG.radarDebounceMs),
  };
}

/**
 * Subscribes to VibeGuard configuration changes and invokes the listener with the updated config.
 */
export function onConfigChange(listener: (config: VibeGuardConfig) => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('vibeguard')) {
      listener(getConfig());
    }
  });
}
