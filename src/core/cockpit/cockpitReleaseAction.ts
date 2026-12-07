import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileExists, isPathWithinDirectory, readFileIfExists } from '../fs/fsHelpers';
import { GitClient } from '../git/gitClient';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
  type ReleaseProjectProfile,
  type ReleaseSetupStatus,
} from '../release/releaseGuard';

export interface SetupReleaseExecutionResult {
  profile: ReleaseProjectProfile;
  defaultBranch: string;
  status: ReleaseSetupStatus;
  workflowPath: string;
  changelogPath: string;
  createdChangelog: boolean;
}

const RELEASE_CANDIDATE_FILES: readonly string[] = [
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'setup.py',
  'Pipfile',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'pubspec.yaml',
  '.github/workflows/release-please.yml',
  '.github/workflows/release-please.yaml',
  'release-please-config.json',
  '.release-please-manifest.json',
  'CHANGELOG.md',
];

async function listExistingReleasePaths(workspaceRoot: string): Promise<string[]> {
  const checked = await Promise.all(
    RELEASE_CANDIDATE_FILES.map(async (rel) =>
      (await fileExists(path.join(workspaceRoot, rel))) ? rel : null,
    ),
  );
  return checked.filter((p): p is string => p !== null);
}

/**
 * Sets up release-please workflow, config, manifest, and initial CHANGELOG.md without overwriting existing files.
 */
export async function executeSetupRelease(
  workspaceRoot: string,
): Promise<SetupReleaseExecutionResult> {
  const git = new GitClient(workspaceRoot);
  const existingPaths = await listExistingReleasePaths(workspaceRoot);
  const status = inspectReleaseSetup(existingPaths);

  const [pkg, py, cargo, pubspec, isRepo] = await Promise.all([
    readFileIfExists(path.join(workspaceRoot, 'package.json')),
    readFileIfExists(path.join(workspaceRoot, 'pyproject.toml')),
    readFileIfExists(path.join(workspaceRoot, 'Cargo.toml')),
    readFileIfExists(path.join(workspaceRoot, 'pubspec.yaml')),
    git.isRepository(),
  ]);
  const profile = detectReleaseProjectProfile(existingPaths, pkg, py, {
    cargoToml: cargo,
    pubspecYaml: pubspec,
  });
  const currentBranch = isRepo ? await git.getCurrentBranch() : null;
  const defaultBranch =
    currentBranch === 'main' || currentBranch === 'master' || currentBranch === 'trunk'
      ? currentBranch
      : 'main';
  const generated = generateReleaseGuardFiles(profile, defaultBranch, {
    hasExistingChangelog: status.hasChangelog,
  });

  const existingSet = new Set(existingPaths);
  const hasReleaseYaml = existingSet.has('.github/workflows/release-please.yaml');
  const workflowPath = path.join(
    workspaceRoot,
    '.github',
    'workflows',
    hasReleaseYaml && !existingSet.has('.github/workflows/release-please.yml')
      ? 'release-please.yaml'
      : 'release-please.yml',
  );
  const configPath = path.join(workspaceRoot, 'release-please-config.json');
  const manifestPath = path.join(workspaceRoot, '.release-please-manifest.json');
  const changelogPath = path.join(workspaceRoot, 'CHANGELOG.md');
  const shouldWriteWorkflow =
    !existingSet.has('.github/workflows/release-please.yml') && !hasReleaseYaml;
  const shouldWriteConfig = !existingSet.has('release-please-config.json');
  const shouldWriteManifest = !existingSet.has('.release-please-manifest.json');

  await mkdir(path.dirname(workflowPath), { recursive: true });
  const targetsToWrite: Array<{ path: string; content: string }> = [];
  if (shouldWriteWorkflow) {
    targetsToWrite.push({ path: workflowPath, content: generated.workflowYaml });
  }
  if (shouldWriteConfig) {
    targetsToWrite.push({ path: configPath, content: generated.configJson });
  }
  if (shouldWriteManifest) {
    targetsToWrite.push({ path: manifestPath, content: generated.manifestJson });
  }
  if (generated.changelogMd !== null) {
    targetsToWrite.push({ path: changelogPath, content: generated.changelogMd });
  }

  for (const target of targetsToWrite) {
    if (!(await isPathWithinDirectory(path.dirname(target.path), workspaceRoot))) {
      throw new Error(`Refusing to write outside authorized workspace: ${target.path}`);
    }
  }
  await Promise.all(targetsToWrite.map((target) => writeFile(target.path, target.content, 'utf8')));

  return {
    profile,
    defaultBranch,
    status,
    workflowPath,
    changelogPath,
    createdChangelog: generated.changelogMd !== null,
  };
}
