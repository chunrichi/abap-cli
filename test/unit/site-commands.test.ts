import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMAND_SPECS } from '../../src/abap_cli/registry/commands.js';

function siteCommandNames(): string[] {
  const file = path.resolve(process.cwd(), 'site/assets/app.js');
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf('const COMMANDS = [');
  const end = source.indexOf('  ];', start);
  const block = source.slice(start, end);
  return [...block.matchAll(/\{\s*group:\s*'[^']+',\s*name:\s*'([^']+)'/g)].map((match) => match[1]);
}

describe('project-site command browser', () => {
  const names = siteCommandNames();
  const topLevel = COMMAND_SPECS.map((spec) => spec.name);

  it('renders every top-level command exactly once', () => {
    expect(names).toHaveLength(topLevel.length);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(names)).toEqual(new Set(topLevel));
  });

  it('shows the current command count in the hero, stats and command heading', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'site/index.html'), 'utf8');
    const count = String(topLevel.length);
    expect(html).toContain(`<span data-count="${count}">${count}</span>`);
    expect(html).toContain(`<strong>${count}</strong> <span data-i18n="hero.fact2">commands</span>`);
    expect(html).toContain(`data-i18n-html="commands.title">${count} commands.`);
  });
});
