#!/usr/bin/env node
/**
 * Bundle the CLI with esbuild.
 *
 * Output:
 *   - dist/index.js              entry (`abap` bin target)
 *   - dist/chunks/*.js           lazy command chunks + shared modules
 *   - dist/registry/commands.js  command manifest for docs scripts
 *
 * Splitting keeps the lazy command registry intact (uninvoked commands live
 * in their own chunks) while collapsing the 300+ per-file ESM modules into a
 * few bundled chunks, which removes most of the per-invocation module
 * resolution / parse cost.
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

// ESM output has no `require` in scope: bundled CJS dependencies call
// require('util') etc., and config/secrets/keytar.ts resolves the optional
// native module through createRequire. Provide the real thing per chunk.
const banner = {
  js: "import { createRequire as __abapCliCreateRequire } from 'node:module'; const require = __abapCliCreateRequire(import.meta.url);",
};

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
  legalComments: 'none',
};

await esbuild.build({
  ...common,
  entryPoints: [path.join(repoRoot, 'src/abap_cli/index.ts')],
  outdir: path.join(repoRoot, 'dist'),
  entryNames: 'index',
  chunkNames: 'chunks/[name]-[hash]',
  splitting: true,
  minify: true,
  banner,
});

// Docs tooling (scripts/gen-docs.mjs, scripts/check-docs.mjs) imports
// COMMAND_SPECS from dist/registry/commands.js. Emit it as a standalone small
// module; the lazy `load` callbacks keep their dynamic imports to command
// modules, which docs tooling never invokes.
await esbuild.build({
  ...common,
  entryPoints: [path.join(repoRoot, 'src/abap_cli/registry/commands.ts')],
  outfile: path.join(repoRoot, 'dist/registry/commands.js'),
  minify: false,
  external: ['../commands/*'],
});
