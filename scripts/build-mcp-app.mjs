import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { build } from 'esbuild';

async function main() {
  const entry = path.resolve(process.cwd(), 'src/plugin/mcp/app/cockpitApp.ts');
  const outHtml = path.resolve(process.cwd(), 'plugin/dist/cockpit-app.html');
  const pkgRaw = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const appVersion = typeof pkg.version === 'string' ? pkg.version : '0.0.0-dev';

  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    write: false,
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
  });

  const bundledJs = result.outputFiles?.[0]?.text ?? '';
  if (!bundledJs) {
    throw new Error('Failed to bundle cockpitApp.ts');
  }
  const safeBundledJs = bundledJs.replace(/<\/script/gi, '<\\/script');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VibeGuard Cockpit</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 12px;
      background: var(--color-background-primary, #111318);
      color: var(--color-text-primary, #eef1f7);
      font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
      font-size: 13px;
      line-height: 1.45;
    }
    .header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .header-actions { display: flex; gap: 4px; flex-shrink: 0; }
    .title { font-size: 15px; font-weight: 700; }
    .path-sub {
      font-size: 11px;
      color: var(--color-text-secondary, #9aa4b5);
      word-break: break-all;
      margin-top: 2px;
    }
    .switcher-bar { display: flex; flex-direction: column; gap: 6px; }
    .ws-input-row { display: flex; gap: 6px; }
    .input-text, .select-ws {
      width: 100%;
      padding: 5px 8px;
      border-radius: 6px;
      font-size: 12px;
      font-family: inherit;
      background: var(--color-background-primary, #111318);
      color: var(--color-text-primary, #eef1f7);
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.3));
    }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .chip, .pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--color-background-secondary, #1c2029);
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.25));
      color: var(--color-text-primary, #eef1f7);
    }
    .pill-warning { border-color: #d29922; color: #f0c05a; }
    .pill-critical { border-color: #f85149; color: #ff7b72; }
    .pill-safe { border-color: #2ea043; color: #56d364; }
    .card {
      background: var(--color-background-secondary, #181b22);
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.22));
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .section-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    .muted { font-size: 12px; color: var(--color-text-secondary, #9aa4b5); margin-top: 4px; }
    .prd-progress {
      display: block;
      width: 100%;
      height: 6px;
      margin-top: 8px;
      border: none;
      border-radius: 999px;
      overflow: hidden;
      appearance: none;
      -webkit-appearance: none;
      background: rgba(127, 127, 127, 0.2);
    }
    .prd-progress::-webkit-progress-bar {
      background: rgba(127, 127, 127, 0.2);
      border-radius: 999px;
    }
    .prd-progress::-webkit-progress-value {
      background: #2ea043;
      border-radius: 999px;
    }
    .prd-progress::-moz-progress-bar {
      background: #2ea043;
      border-radius: 999px;
    }
    .doc-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .doc-pill {
      appearance: none;
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.3));
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      background: transparent;
      color: var(--color-text-primary, #eef1f7);
    }
    .doc-ready { border-color: rgba(46, 160, 67, 0.55); background: rgba(46, 160, 67, 0.14); }
    .doc-skeleton { border-color: rgba(210, 153, 34, 0.55); background: rgba(210, 153, 34, 0.14); }
    .doc-missing { opacity: 0.6; }
    .btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .btn-stack { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .btn, .setup-btn {
      appearance: none;
      border-radius: 6px;
      padding: 7px 10px;
      font-size: 12px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.25));
    }
    .btn:disabled, .setup-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-sm { padding: 4px 8px; font-size: 11px; }
    .btn-primary { background: #2563eb; color: #fff; border-color: #2563eb; }
    .btn-secondary { background: var(--color-background-primary, #111318); color: var(--color-text-primary, #eef1f7); }
    .btn-danger { background: #b91c1c; color: #fff; border-color: #b91c1c; }
    .setup-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      text-align: left;
      width: 100%;
      background: var(--color-background-primary, #111318);
      color: var(--color-text-primary, #eef1f7);
    }
    .setup-main { display: flex; flex-direction: column; gap: 1px; }
    .setup-desc { font-size: 11px; font-weight: 400; color: var(--color-text-secondary, #9aa4b5); }
    .setup-accordion {
      border: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.25));
      border-radius: 6px;
      background: var(--color-background-primary, #111318);
      overflow: hidden;
    }
    .setup-acc-summary {
      list-style: none;
      cursor: pointer;
      padding: 7px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
      user-select: none;
    }
    .setup-acc-summary::-webkit-details-marker { display: none; }
    .setup-acc-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .setup-chevron { font-size: 10px; display: inline-block; transition: transform 120ms ease; }
    .setup-accordion[open] .setup-chevron { transform: rotate(90deg); }
    .setup-acc-body {
      border-top: 1px solid var(--color-border-primary, rgba(127, 127, 127, 0.2));
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .setup-item { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .setup-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .dot-ok { background: #2ea043; }
    .dot-missing { background: #d29922; }
    .dot-warning { background: #f85149; }
    .setup-item-main { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .setup-item-label { font-size: 12px; font-weight: 500; }
    .setup-item-detail { font-size: 11px; color: var(--color-text-secondary, #9aa4b5); }
    .setup-install-btn {
      appearance: none;
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      border: 1px solid #2563eb;
      background: #2563eb;
      color: #fff;
      flex-shrink: 0;
    }
    .setup-install-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .setup-global-btn { width: 100%; margin-top: 2px; }
    .notice {
      border-radius: 6px;
      padding: 7px 10px;
      margin-bottom: 10px;
      font-size: 12px;
      border: 1px solid rgba(46, 160, 67, 0.5);
      background: rgba(46, 160, 67, 0.12);
    }
    .notice-error { border-color: rgba(248, 81, 73, 0.55); background: rgba(248, 81, 73, 0.14); }
  </style>
</head>
<body>
  <div id="app"></div>
  <script>${safeBundledJs}</script>
</body>
</html>
`;

  await mkdir(path.dirname(outHtml), { recursive: true });
  await writeFile(outHtml, html, 'utf8');
  process.stdout.write(
    `Built MCP App HTML: ${path.relative(process.cwd(), outHtml)} (${Buffer.byteLength(html)} bytes)\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
