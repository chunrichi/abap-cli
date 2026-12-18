#!/usr/bin/env node
/**
 * kb-query — query the packaged consulting knowledge base (project-consulting pack).
 *
 *   node scripts/kb-query.mjs list
 *   node scripts/kb-query.mjs find "<keywords>" [--json]
 *
 * Exit codes: 0 ok (no hits is still 0, with a clear message) · 2 bad usage.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const kbDir = path.resolve(here, '..', 'assets', 'kb');

function loadKb() {
  const indexPath = path.join(kbDir, 'index.json');
  if (!fs.existsSync(indexPath)) return [];
  try {
    const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    return Array.isArray(index.entries) ? index.entries : [];
  } catch (err) {
    console.error(`Error [INPUT]: cannot parse KB index: ${err.message}`);
    process.exit(2);
  }
}

function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd === 'list' || (!cmd && argv.length === 0)) {
    const entries = loadKb();
    if (entries.length === 0) {
      console.log('KB is empty (assets/kb/index.json missing).');
      return;
    }
    for (const e of entries) console.log(`${e.id} [${e.module}] ${e.title}`);
    console.log(`\n${entries.length} KB entries.`);
    return;
  }
  if (cmd === 'find') {
    const rest = argv.slice(1);
    const asJson = rest.includes('--json');
    const terms = rest.filter((t) => t !== '--json').join(' ').trim().toLowerCase();
    if (!terms) {
      console.error('Error [USAGE]: kb-query find requires keywords');
      process.exit(2);
    }
    const tokens = terms.split(/\s+/).filter(Boolean);
    const hits = loadKb()
      .map((e) => {
        const hay = `${e.id} ${e.module} ${e.title} ${(e.keywords ?? []).join(' ')} ${e.body}`.toLowerCase();
        const score = tokens.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0);
        return { e, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    if (asJson) {
      console.log(JSON.stringify({ query: terms, hits: hits.map((h) => ({ ...h.e, score: h.score })) }, null, 2));
      return;
    }
    if (hits.length === 0) {
      console.log(`No KB entries matched "${terms}". Knowledge base does not cover this — say so and list the system facts to verify.`);
      return;
    }
    for (const { e, score } of hits) {
      console.log(`## ${e.id} — ${e.title} [${e.module}] (score ${score})`);
      console.log(e.body.trim());
      if (e.sources?.length) console.log(`Sources: ${e.sources.join(' | ')}`);
      console.log('');
    }
    return;
  }
  if (cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log('usage: kb-query.mjs list | find "<keywords>" [--json]');
    return;
  }
  console.error(`Error [USAGE]: unknown subcommand "${cmd}" (use list | find)`);
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
