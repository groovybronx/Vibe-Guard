import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { build, context } from 'esbuild';

async function main() {
  const args = process.argv.slice(2);
  const watchMode = args.includes('--watch');
  const positional = args.filter((arg) => arg !== '--watch');
  const [entryArg, outfileArg] = positional;

  if (!entryArg || !outfileArg) {
    throw new Error('Usage: node scripts/build-node-bundle.mjs <entry> <outfile> [--watch]');
  }

  const pkgRaw = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const appVersion = typeof pkg.version === 'string' ? pkg.version : '0.0.0-dev';

  const buildOptions = {
    entryPoints: [path.resolve(process.cwd(), entryArg)],
    bundle: true,
    minify: true,
    outfile: path.resolve(process.cwd(), outfileArg),
    format: 'cjs',
    platform: 'node',
    sourcemap: true,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
  };

  if (watchMode) {
    const ctx = await context(buildOptions);
    await ctx.watch();
    process.stdout.write(`Watching ${entryArg} -> ${outfileArg}\n`);
    return;
  }

  await build(buildOptions);
  process.stdout.write(`Built ${outfileArg} (v${appVersion})\n`);
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
