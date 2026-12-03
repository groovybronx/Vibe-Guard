export type GithubCreationStrategy = 'gh-cli' | 'ide-api' | 'none';

/**
 * Converts a folder or user-entered name into a clean GitHub repository slug.
 */
export function normalizeRepoSlug(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');

  return cleaned.length > 0 ? cleaned.slice(0, 100) : 'my-project';
}

/**
 * Validates a GitHub repository name slug.
 */
export function isValidRepoSlug(slug: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(slug) && !slug.startsWith('.') && !slug.endsWith('.');
}

/**
 * Selects the repository creation strategy based on available authentication methods.
 */
export function selectGithubCreationStrategy(
  ghAuthenticated: boolean,
  hasIdeSession: boolean,
): GithubCreationStrategy {
  if (ghAuthenticated) {
    return 'gh-cli';
  }
  if (hasIdeSession) {
    return 'ide-api';
  }
  return 'none';
}

/**
 * Detects GitHub's GH007 push rejection caused by private email privacy settings.
 */
export function isGithubEmailPrivacyError(errorMessage: string): boolean {
  const lower = errorMessage.toLowerCase();
  return lower.includes('gh007') || lower.includes('email privacy restrictions');
}

/**
 * Builds a standard GitHub noreply email address from a user ID and login.
 */
export function buildGithubNoreplyEmail(userId: number | string, login: string): string {
  return `${String(userId).trim()}+${login.trim()}@users.noreply.github.com`;
}
