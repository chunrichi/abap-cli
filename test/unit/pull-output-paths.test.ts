/**
 * Flat pull-output guard.
 *
 * abap pull writes every artifact directly under --dir (default src/), so a
 * pull flow may only combine the output directory with a single filename —
 * never insert a type/object subdirectory. This scans the pull flow sources
 * (every pull-*.ts plus the shared UCON flow) for path builders that stack
 * extra segments; new flows are scanned automatically by filename.
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const EDIT_FLOWS = path.resolve(__dirname, '../../src/abap_cli/flows/edit');

type PathKind = 'join' | 'resolve';

interface Token {
  kind: 'ident' | 'string' | 'template' | 'punct';
  text: string;
}

interface Finding {
  file: string;
  call: string;
  reason: string;
}

const isIdentStart = (ch: string): boolean => /[A-Za-z_$]/.test(ch);
const isIdentPart = (ch: string): boolean => /[A-Za-z0-9_$]/.test(ch);

/** Minimal TS lexer: enough to split call arguments and skip comments. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      while (j < source.length && source[j] !== quote) {
        if (source[j] === '\\') j++;
        j++;
      }
      tokens.push({ kind: 'string', text: source.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (ch === '\u0060') {
      // Capture the whole template literal (including nested expressions).
      let j = i + 1;
      let depth = 0;
      while (j < source.length) {
        const c = source[j]!;
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (depth === 0) {
          if (c === '\u0060') break;
          if (c === '$' && source[j + 1] === '{') {
            depth = 1;
            j += 2;
            continue;
          }
          j++;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') depth--;
        j++;
      }
      tokens.push({ kind: 'template', text: source.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < source.length && isIdentPart(source[j]!)) j++;
      tokens.push({ kind: 'ident', text: source.slice(i, j) });
      i = j;
      continue;
    }
    tokens.push({ kind: 'punct', text: ch });
    i++;
  }
  return tokens;
}

/** A static slash or backslash inside a filename expression adds path segments. */
function hasStaticSeparator(tokens: Token[]): boolean {
  for (const token of tokens) {
    if (token.kind === 'string') {
      const value = token.text.slice(1, -1);
      if (value.includes('/') || value.includes('\\')) return true;
    } else if (token.kind === 'template') {
      // Static parts only: interpolated expressions may legally yield a filename.
      const withoutExpressions = token.text.replace(new RegExp('\\$\\{[^}]*\\}', 'g'), '');
      if (withoutExpressions.includes('/') || withoutExpressions.includes('\\')) return true;
    }
  }
  return false;
}

interface PathCall {
  kind: PathKind;
  args: Token[][];
  text: string;
}

function findPathCalls(tokens: Token[]): PathCall[] {
  const calls: PathCall[] = [];
  for (let i = 0; i + 3 < tokens.length; i++) {
    const object = tokens[i]!;
    const dot = tokens[i + 1]!;
    const method = tokens[i + 2]!;
    const open = tokens[i + 3]!;
    if (
      object.kind !== 'ident' ||
      object.text !== 'path' ||
      dot.text !== '.' ||
      method.kind !== 'ident' ||
      (method.text !== 'join' && method.text !== 'resolve') ||
      open.text !== '('
    ) {
      continue;
    }
    const args: Token[][] = [[]];
    let depth = 0;
    let j = i + 4;
    for (; j < tokens.length; j++) {
      const token = tokens[j]!;
      if (token.kind === 'punct') {
        if (token.text === '(' || token.text === '[' || token.text === '{') {
          depth++;
        } else if (token.text === ')' || token.text === ']' || token.text === '}') {
          if (depth === 0 && token.text === ')') break;
          depth--;
        } else if (token.text === ',' && depth === 0) {
          args.push([]);
          continue;
        }
      }
      args[args.length - 1]!.push(token);
    }
    if (args.length === 1 && args[0]!.length === 0) args.length = 0;
    calls.push({
      kind: method.text,
      args,
      text: tokens
        .slice(i, j + 1)
        .map((token) => token.text)
        .join(' '),
    });
  }
  return calls;
}

function checkPathCall(file: string, call: PathCall, findings: Finding[]): void {
  const report = (reason: string): void => {
    findings.push({ file, call: call.text, reason });
  };
  if (call.kind === 'join') {
    if (call.args.length !== 2) {
      report('path.join must combine the output directory with exactly one filename');
      return;
    }
    if (hasStaticSeparator(call.args[1]!)) {
      report('the filename argument must not contain a static path separator');
    }
    return;
  }
  if (call.args.length > 3) {
    report('path.resolve may take at most <cwd>, <output dir>, <filename>');
    return;
  }
  for (const arg of call.args.slice(1)) {
    if (hasStaticSeparator(arg)) {
      report('arguments after the first must not contain a static path separator');
      return;
    }
  }
}

function scanSource(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  for (const call of findPathCalls(tokenize(text))) checkPathCall(file, call, findings);
  return findings;
}

/** Every pull-*.ts module plus the shared UCON flow that owns its pull path. */
function pullFlowSources(): { file: string; text: string }[] {
  return fs
    .readdirSync(EDIT_FLOWS)
    .filter(
      (file) =>
        file.endsWith('.ts') && (file.startsWith('pull-') || file === 'ucon-object-flows.ts'),
    )
    .sort()
    .map((file) => ({ file, text: fs.readFileSync(path.join(EDIT_FLOWS, file), 'utf8') }));
}

describe('abap pull flat output paths', () => {
  it('scans every pull flow and finds no nested output path', () => {
    const files = pullFlowSources();
    expect(files.length).toBeGreaterThan(0);
    const findings = files.flatMap(({ file, text }) => scanSource(file, text));
    expect(findings).toEqual([]);
  });

  it('flags directory segments added through join or resolve', () => {
    const bt = String.fromCharCode(96);
    const nested = [
      "path.join(opts.dir, 'clas', filename);",
      "path.join(opts.dir, 'clas/' + filename);",
      'path.join(opts.dir, ' + bt + 'clas/$' + '{filename}' + bt + ');',
      "path.resolve(process.cwd(), opts.dir, 'clas', filename);",
      'path.resolve(process.cwd(), ' + bt + '$' + '{opts.dir}/clas' + bt + ', filename);',
    ];
    for (const source of nested) {
      expect(scanSource('fixture.ts', source), source).not.toEqual([]);
    }
    const flat = [
      'path.join(opts.dir, filename);',
      'path.join(root, ' + bt + '$' + '{token}.ddls.json' + bt + ');',
      'path.resolve(process.cwd(), dir, filename);',
      'path.resolve(process.cwd(), relPath);',
      'path.resolve(opts.rootDir);',
    ];
    for (const source of flat) {
      expect(scanSource('fixture.ts', source), source).toEqual([]);
    }
  });
});
