import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('project-site Chinese translations', () => {
  const html = readFileSync(path.resolve(process.cwd(), 'site/index.html'), 'utf8');
  const source = readFileSync(path.resolve(process.cwd(), 'site/assets/app.js'), 'utf8');
  const start = source.indexOf('const ZH = {');
  const end = source.indexOf('\n  };', start);
  const zhBlock = source.slice(start, end);
  const zhKeys = new Set([...zhBlock.matchAll(/\n\s*'([^']+)':/g)].map((match) => match[1]));
  const htmlKeys = [...new Set([...html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)].map((match) => match[1]))];

  it('translates every data-i18n key used in the page', () => {
    const missing = htmlKeys.filter((key) => !zhKeys.has(key));
    expect(missing).toEqual([]);
  });
});
