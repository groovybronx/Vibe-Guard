import * as path from 'node:path';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  type RecommendedRule,
  recordOccurrence,
} from '../agents/ruleTracker';
import { readBoundedWorkspaceFile } from '../fs/fsHelpers';
import { analyzeDocument, collectWorkspaceRadarFiles } from '../radar/analyzer';

export const MAX_COCKPIT_RADAR_FILES = 200;
export const MAX_COCKPIT_RADAR_FILE_BYTES = 512 * 1024;
const RADAR_CACHE_TTL_MS = 30_000;

export interface WorkspaceRadarScanResult {
  scannedCount: number;
  omittedCount: number;
  failedFiles: Array<{ relPath: string; message: string }>;
  findingsCount: number;
  criticalCount: number;
  sampleWarnings: string[];
  recommendedRules: RecommendedRule[];
}

interface RadarCacheEntry {
  expiresAt: number;
  result: WorkspaceRadarScanResult;
}

const radarScanCache = new Map<string, RadarCacheEntry>();
let globalCacheGeneration = 0;
const radarCacheGeneration = new Map<string, number>();

/**
 * Invalidates the cached Radar workspace scan for `workspaceRoot`, or clears all entries when omitted.
 */
export function invalidateWorkspaceRadarCache(workspaceRoot?: string): void {
  if (workspaceRoot === undefined) {
    globalCacheGeneration += 1;
    radarScanCache.clear();
    radarCacheGeneration.clear();
    return;
  }
  const key = path.resolve(workspaceRoot);
  radarScanCache.delete(key);
  radarCacheGeneration.set(key, (radarCacheGeneration.get(key) ?? 0) + 1);
}

/**
 * Runs a bounded, symlink-safe Radar scan across workspace files with a 30s per-workspace cache.
 */
export async function runWorkspaceRadarScan(
  workspaceRoot: string,
  options?: { bypassCache?: boolean; now?: number },
): Promise<WorkspaceRadarScanResult> {
  const cacheKey = path.resolve(workspaceRoot);
  const startGlobalGen = globalCacheGeneration;
  const startKeyGen = radarCacheGeneration.get(cacheKey) ?? 0;
  const now = options?.now ?? Date.now();
  if (!options?.bypassCache) {
    const cached = radarScanCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
  }

  let allRadarFiles: string[] = [];
  try {
    allRadarFiles = await collectWorkspaceRadarFiles(workspaceRoot);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      scannedCount: 0,
      omittedCount: 0,
      failedFiles: [{ relPath: '.', message }],
      findingsCount: 0,
      criticalCount: 0,
      sampleWarnings: [],
      recommendedRules: [],
    };
  }

  const radarFiles = allRadarFiles.slice(0, MAX_COCKPIT_RADAR_FILES);
  const omittedCount = Math.max(0, allRadarFiles.length - radarFiles.length);

  let scannedCount = 0;
  let findingsCount = 0;
  let criticalCount = 0;
  const failedFiles: Array<{ relPath: string; message: string }> = [];
  const sampleWarnings: string[] = [];
  let trackerState = createInitialTrackerState();

  for (const relPath of radarFiles) {
    try {
      const content = await readBoundedWorkspaceFile(
        workspaceRoot,
        relPath,
        MAX_COCKPIT_RADAR_FILE_BYTES,
      );
      if (content === null) {
        continue;
      }
      scannedCount += 1;
      const findings = await analyzeDocument(relPath, content);
      for (const finding of findings) {
        findingsCount += 1;
        if (finding.severity === 'critical') {
          criticalCount += 1;
        }
        if (sampleWarnings.length < 5) {
          sampleWarnings.push(
            `${relPath}:${finding.range.start.line + 1} [${finding.severity}] ${finding.ruleId}`,
          );
        }
        trackerState = recordOccurrence(trackerState, {
          kind: 'radar',
          ruleId: finding.ruleId,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failedFiles.push({ relPath, message });
      process.stderr.write(`[VibeGuard Cockpit] Failed to scan "${relPath}": ${message}\n`);
    }
  }

  const result: WorkspaceRadarScanResult = {
    scannedCount,
    omittedCount,
    failedFiles,
    findingsCount,
    criticalCount,
    sampleWarnings,
    recommendedRules: deriveRecommendedRules(trackerState, 2),
  };

  if (
    globalCacheGeneration === startGlobalGen &&
    (radarCacheGeneration.get(cacheKey) ?? 0) === startKeyGen
  ) {
    radarScanCache.set(cacheKey, {
      expiresAt: now + RADAR_CACHE_TTL_MS,
      result,
    });
  }

  return result;
}

/**
 * Computes Setup Guard Radar metrics from a completed scan and existing `AGENTS.md` content.
 */
export function computeRadarMetrics(
  scan: WorkspaceRadarScanResult,
  agentsMdContent: string | null,
): { criticalSecretsCount: number; pendingAgentsRuleCount: number } {
  const existingAgents = agentsMdContent ?? '';
  const pendingAgentsRuleCount = scan.recommendedRules.filter(
    (rule) => !existingAgents.includes(rule.text),
  ).length;

  return {
    criticalSecretsCount: scan.criticalCount,
    pendingAgentsRuleCount,
  };
}
