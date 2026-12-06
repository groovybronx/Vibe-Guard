declare const __APP_VERSION__: string | undefined;

function resolveFallbackVersion(): string {
  if (typeof process !== 'undefined' && typeof process.env.npm_package_version === 'string') {
    const envVersion = process.env.npm_package_version.trim();
    if (envVersion.length > 0) {
      return envVersion;
    }
  }
  return '0.0.0-dev';
}

/**
 * Single-source application version injected at build/test time from `package.json`.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.length > 0
    ? __APP_VERSION__
    : resolveFallbackVersion();
