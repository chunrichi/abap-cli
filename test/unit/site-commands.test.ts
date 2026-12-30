import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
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

interface GeneratedCommand {
  usage: string;
  options: { name: string; required: boolean; description: string }[];
  examples: { command: string }[];
}

function loadGeneratedCommands(): Record<string, GeneratedCommand> {
  const file = path.resolve(process.cwd(), 'site/assets/commands.js');
  const context: { window: { ABAP_COMMANDS?: Record<string, GeneratedCommand> } } = { window: {} };
  runInNewContext(readFileSync(file, 'utf8'), context);
  return context.window.ABAP_COMMANDS ?? {};
}

describe('project-site command browser', () => {
  const names = siteCommandNames();
  const topLevel = COMMAND_SPECS.map((spec) => spec.name);
  const schemas = loadGeneratedCommands();

  it('renders every top-level command exactly once', () => {
    expect(names).toHaveLength(topLevel.length);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(names)).toEqual(new Set(topLevel));
  });

  it('ships schema data for every top-level command', () => {
    expect(new Set(Object.keys(schemas))).toEqual(new Set(topLevel));
    for (const name of topLevel) {
      const schema = schemas[name]!;
      expect(schema.usage.length).toBeGreaterThan(0);
      expect(Array.isArray(schema.options)).toBe(true);
      expect(Array.isArray(schema.examples)).toBe(true);
      for (const option of schema.options) {
        expect(option.name.startsWith('--')).toBe(true);
        expect(typeof option.description).toBe('string');
      }
    }
  });

  it('shows the current command count in the hero and command heading', () => {
    const html = readFileSync(path.resolve(process.cwd(), 'site/index.html'), 'utf8');
    const count = String(topLevel.length);
    expect(html).toContain(`<strong>${count}</strong> <span data-i18n="hero.fact2">commands</span>`);
    expect(html).toContain(`data-i18n-html="commands.title">${count} commands.`);
  });
});
