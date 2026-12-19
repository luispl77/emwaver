#!/usr/bin/env node
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const KERNEL_DIR = process.env.KERNEL_DIR ? resolve(process.env.KERNEL_DIR) : resolve(ROOT, '../kernel');
const OUT = resolve(ROOT, '../ui/os-ui');
const watch = process.argv.includes('--watch');

const CANDIDATE_NODE_PATHS = [
  resolve(ROOT, 'node_modules'),
  ...(process.env.NODE_PATH ? process.env.NODE_PATH.split(':').filter(Boolean) : []),
  '/home/dev/shopkit-site/studio/ui/node_modules',
  resolve(ROOT, '../../web/node_modules'),
].filter((p) => existsSync(p));

async function loadEsbuild() {
  try {
    return await import('esbuild');
  } catch {
    for (const dir of CANDIDATE_NODE_PATHS) {
      const esm = resolve(dir, 'esbuild/lib/main.js');
      if (existsSync(esm)) {
        const req = createRequire(resolve(dir, '_anchor.js'));
        return req('esbuild');
      }
    }
    throw new Error('esbuild not found in node_modules, NODE_PATH, studio/ui/node_modules, or web/node_modules');
  }
}

const esbuild = await loadEsbuild();
mkdirSync(OUT, { recursive: true });

const config = {
  entryPoints: [resolve(ROOT, 'src/index.jsx')],
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  outfile: resolve(OUT, 'workspace.js'),
  sourcemap: watch,
  minify: !watch,
  target: ['es2022'],
  nodePaths: CANDIDATE_NODE_PATHS,
  alias: {
    '@kernel/ui-react': resolve(KERNEL_DIR, 'kernel/ui-react/src/index.js'),
    '@kernel/ui-react/styles.css': resolve(KERNEL_DIR, 'kernel/ui-react/src/styles/index.css'),
  },
  loader: {
    '.css': 'css',
  },
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(config);
  await ctx.watch();
  console.log('[emwaver-os-ui] watching...');
} else {
  await esbuild.build(config);
  console.log('[emwaver-os-ui] built lab/ui/os-ui/workspace.js & workspace.css');
}
