/**
 * Client-side ABAP source facts (structure + semantic hints) — analyzer v1.
 *
 * This is a deterministic token scan over local ABAP source: it never calls
 * SAP and is NOT the compiler AST. Comments and string literals are excluded
 * from keyword matching, and every fact carries a 1-based evidence line so a
 * reader (or the abap-review / abap-spec skills) can verify it against the
 * source. Dynamic SQL / dynamic CALL names are not resolved and MODIFY /
 * DELETE targets may be internal tables under the same keyword — the
 * coverage note records these limits.
 */

export interface SourceStats {
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
}

export interface StructureEntry {
  kind: 'class' | 'interface' | 'method' | 'form' | 'function' | 'module';
  name: string;
  line: number;
  endLine: number;
  parent?: string;
  state?: 'definition' | 'implementation';
}

export interface TableEntry {
  table: string;
  operation: 'read' | 'insert' | 'update' | 'delete' | 'modify';
  line: number;
}

export interface CallEntry {
  kind: 'function' | 'method' | 'form' | 'submit' | 'transformation' | 'event';
  name: string;
  line: number;
}

export interface MessageEntry {
  type?: string;
  number?: string;
  messageClass?: string;
  text?: string;
  line: number;
}

export interface AuthorityCheckEntry {
  object: string;
  fields: string[];
  line: number;
}

export interface IncludeEntry { name: string; line: number; }

export interface ParameterEntry {
  kind: 'parameter' | 'select-option';
  name: string;
  typeKind?: 'TYPE' | 'LIKE';
  type?: string;
  for?: string;
  line: number;
}

export interface SourceFacts {
  stats: SourceStats;
  structure: StructureEntry[];
  tables: TableEntry[];
  calls: CallEntry[];
  messages: MessageEntry[];
  authorityChecks: AuthorityCheckEntry[];
  includes: IncludeEntry[];
  parameters: ParameterEntry[];
  analyzer: { name: 'source-facts-v1'; note: string };
}

export const ANALYZE_SECTIONS = ['structure', 'tables', 'calls', 'messages', 'authorityChecks', 'includes', 'parameters'] as const;
export type AnalyzeSection = (typeof ANALYZE_SECTIONS)[number];

interface Token {
  kind: 'word' | 'string' | 'template' | 'number' | 'punct';
  value: string;
  upper: string;
  line: number;
}

const WORD_START = /[A-Za-z_/%$#~]/;
const WORD_CHAR = /[A-Za-z0-9_/~$%#]/;
const TWO_CHAR_OPS = new Set(['->', '=>', '?=', ':=', '+=', '-=', '*=', '/=', '<>', '<=', '>=', '&&', '**']);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const rawLines = source.split(/\r?\n/);
  for (let li = 0; li < rawLines.length; li += 1) {
    const text = rawLines[li]!;
    const line = li + 1;
    if (text.startsWith('*')) continue; // full-line comment (column 1)
    let i = 0;
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === '"') break; // inline comment
      if (/\s/.test(ch)) { i += 1; continue; }
      if (ch === "'") {
        let j = i + 1;
        let value = '';
        while (j < text.length) {
          if (text[j] === "'") {
            if (text[j + 1] === "'") { value += "'"; j += 2; continue; }
            j += 1; break;
          }
          value += text[j]!;
          j += 1;
        }
        tokens.push({ kind: 'string', value, upper: value.toUpperCase(), line });
        i = j;
        continue;
      }
      if (ch === '`') {
        let j = i + 1;
        let value = '';
        while (j < text.length && text[j] !== '`') { value += text[j]!; j += 1; }
        tokens.push({ kind: 'string', value, upper: value.toUpperCase(), line });
        i = j < text.length ? j + 1 : j;
        continue;
      }
      if (ch === '|') {
        let j = i + 1;
        let value = '';
        while (j < text.length && text[j] !== '|') { value += text[j]!; j += 1; }
        tokens.push({ kind: 'template', value, upper: value.toUpperCase(), line });
        i = j < text.length ? j + 1 : j;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i;
        while (j < text.length && /[0-9]/.test(text[j]!)) j += 1;
        const value = text.slice(i, j);
        tokens.push({ kind: 'number', value, upper: value, line });
        i = j;
        continue;
      }
      if (WORD_START.test(ch) || (ch === '/' && i + 1 < text.length && WORD_START.test(text[i + 1]!))) {
        let j = i + 1;
        while (j < text.length) {
          const c = text[j]!;
          if (WORD_CHAR.test(c)) { j += 1; continue; }
          // Hyphenated ABAP keywords/names (AUTHORITY-CHECK, SELECT-OPTIONS, vbrk-vbeln)
          // stay one word, but `->` remains an operator token.
          if (c === '-' && text[j + 1] !== '>' && j + 1 < text.length && WORD_CHAR.test(text[j + 1]!)) { j += 1; continue; }
          break;
        }
        const value = text.slice(i, j);
        tokens.push({ kind: 'word', value, upper: value.toUpperCase(), line });
        i = j;
        continue;
      }
      const two = text.slice(i, i + 2);
      if (TWO_CHAR_OPS.has(two)) {
        tokens.push({ kind: 'punct', value: two, upper: two, line });
        i += 2;
        continue;
      }
      tokens.push({ kind: 'punct', value: ch, upper: ch, line });
      i += 1;
    }
  }
  return tokens;
}

function lineStats(source: string): SourceStats {
  const raw = source.split(/\r?\n/);
  if (raw.length > 0 && raw[raw.length - 1] === '' && source.endsWith('\n')) raw.pop();
  let blankLines = 0;
  let commentLines = 0;
  let codeLines = 0;
  for (const text of raw) {
    const trimmed = text.trim();
    if (trimmed === '') blankLines += 1;
    else if (text.startsWith('*') || trimmed.startsWith('"')) commentLines += 1;
    else codeLines += 1;
  }
  return { totalLines: raw.length, codeLines, commentLines, blankLines };
}

function isWord(t: Token | undefined): t is Token {
  return t !== undefined && t.kind === 'word';
}

function isStatementEnd(t: Token | undefined): boolean {
  return t !== undefined && t.kind === 'punct' && t.value === '.';
}

function readChain(tokens: Token[], index: number): { value: string; next: number } {
  const t = tokens[index];
  if (!t) return { value: '', next: index };
  if (t.kind === 'string' || t.kind === 'template') return { value: t.value, next: index + 1 };
  if (t.kind !== 'word') return { value: '', next: index };
  let value = t.value;
  let j = index + 1;
  while (j + 1 < tokens.length) {
    const sep = tokens[j]!;
    const nxt = tokens[j + 1]!;
    if (sep.kind === 'punct' && sep.value === '-' && (nxt.kind === 'word' || nxt.kind === 'number')) {
      value += `-${nxt.value}`;
      j += 2;
      continue;
    }
    break;
  }
  return { value, next: j };
}

function extractStructure(tokens: Token[]): StructureEntry[] {
  interface Open { kind: StructureEntry['kind']; name: string; line: number; parent?: string; state?: StructureEntry['state']; }
  const entries: StructureEntry[] = [];
  const stack: Open[] = [];
  const close = (kind: StructureEntry['kind'], line: number): void => {
    for (let s = stack.length - 1; s >= 0; s -= 1) {
      if (stack[s]!.kind === kind) {
        const [open] = stack.splice(s, 1);
        entries.push({
          kind: open!.kind,
          name: open!.name,
          line: open!.line,
          endLine: line,
          ...(open!.parent ? { parent: open!.parent } : {}),
          ...(open!.state ? { state: open!.state } : {}),
        });
        return;
      }
    }
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word') continue;
    const u = t.upper;
    const prev = tokens[i - 1];
    if (prev?.kind === 'punct' && (prev.value === '.' || prev.value === '->' || prev.value === '=>')) {
      // member / method names are not declaration keywords
    }
    if (u === 'ENDCLASS') { close('class', t.line); continue; }
    if (u === 'ENDINTERFACE') { close('interface', t.line); continue; }
    if (u === 'ENDMETHOD') { close('method', t.line); continue; }
    if (u === 'ENDFORM') { close('form', t.line); continue; }
    if (u === 'ENDFUNCTION') { close('function', t.line); continue; }
    if (u === 'ENDMODULE') { close('module', t.line); continue; }
    if (u === 'CLASS') {
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      // CLASS-DATA / CLASS-METHODS tokenize as CLASS '-' DATA / METHODS
      if (tokens[i + 2]?.value === '-' && tokens[i + 2]?.kind === 'punct') continue;
      let state: 'definition' | 'implementation' | undefined;
      let deferred = false;
      for (let j = i + 2; j < tokens.length && !isStatementEnd(tokens[j]); j += 1) {
        const w = tokens[j]!.upper;
        if (tokens[j]!.kind === 'word' && w === 'DEFINITION') state = 'definition';
        else if (tokens[j]!.kind === 'word' && w === 'IMPLEMENTATION') state = 'implementation';
        else if (tokens[j]!.kind === 'word' && (w === 'DEFERRED' || w === 'LOAD')) deferred = true;
      }
      if (deferred || !state) continue;
      const parent = [...stack].reverse().find((o) => o.kind === 'class' || o.kind === 'interface')?.name;
      stack.push({ kind: 'class', name: nameTok.value.toUpperCase(), line: t.line, ...(parent ? { parent } : {}), state });
      continue;
    }
    if (u === 'INTERFACE') {
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      if (prev?.kind === 'word' && (prev.upper === 'IMPLEMENTS' || prev.upper === 'INTERFACES')) continue;
      const last = stack[stack.length - 1];
      // `INTERFACE zif_x LOAD` is a load declaration, not a definition block.
      if (tokens[i + 2]?.upper === 'LOAD') continue;
      const parent = last && (last.kind === 'class' || last.kind === 'interface') ? last.name : undefined;
      stack.push({ kind: 'interface', name: nameTok.value.toUpperCase(), line: t.line, ...(parent ? { parent } : {}) });
      continue;
    }
    if (u === 'METHOD') {
      if (prev?.kind === 'word' && (prev.upper === 'CALL' || prev.upper === 'CLASS' || prev.upper === 'INTERFACE')) continue;
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      const next = tokens[i + 2];
      if (next?.kind === 'punct' && next.value === '(') continue; // call form
      const last = stack[stack.length - 1];
      if (!last || last.kind !== 'class') continue;
      stack.push({ kind: 'method', name: nameTok.value.toUpperCase(), line: t.line, parent: last.name });
      continue;
    }
    if (u === 'FORM') {
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      const last = stack[stack.length - 1];
      if (last && (last.kind === 'class' || last.kind === 'interface')) continue;
      stack.push({ kind: 'form', name: nameTok.value.toUpperCase(), line: t.line });
      continue;
    }
    if (u === 'FUNCTION') {
      if (tokens[i + 1]?.kind === 'punct' && tokens[i + 1]?.value === '-') continue; // FUNCTION-POOL
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      stack.push({ kind: 'function', name: nameTok.value.toUpperCase(), line: t.line });
      continue;
    }
    if (u === 'MODULE') {
      const nameTok = tokens[i + 1];
      if (!isWord(nameTok)) continue;
      if (prev?.kind === 'word' && prev.upper === 'FUNCTION') continue;
      stack.push({ kind: 'module', name: nameTok.value.toUpperCase(), line: t.line });
    }
  }
  const end = tokens.length > 0 ? tokens[tokens.length - 1]!.line : 0;
  for (const open of stack) {
    entries.push({
      kind: open.kind,
      name: open.name,
      line: open.line,
      endLine: end,
      ...(open.parent ? { parent: open.parent } : {}),
      ...(open.state ? { state: open.state } : {}),
    });
  }
  entries.sort((a, b) => a.line - b.line || a.endLine - b.endLine);
  return entries;
}

function extractTables(tokens: Token[]): TableEntry[] {
  const out: TableEntry[] = [];
  const seen = new Set<string>();
  const add = (table: string, operation: TableEntry['operation'], line: number): void => {
    const name = table.replace(/^[@!]/, '').toUpperCase();
    if (name === '' || !/^[A-Z_/][A-Z0-9_/]*$/.test(name)) return;
    if (['SET', 'INTO', 'FROM', 'TABLE', 'VALUES', 'LINES', 'INITIAL', 'ADJACENT', 'WHERE'].includes(name)) return;
    const key = `${operation}:${name}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ table: name, operation, line });
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (isStatementEnd(t) || t.kind !== 'word') continue;
    const u = t.upper;
    if (u === 'SELECT') {
      for (let j = i + 1; j < tokens.length && !isStatementEnd(tokens[j]); j += 1) {
        const w = tokens[j]!;
        if (w.kind !== 'word') continue;
        if (w.upper === 'FROM' || w.upper === 'JOIN') {
          const nxt = tokens[j + 1];
          if (isWord(nxt) && nxt.upper !== 'TABLE') add(nxt.value, 'read', w.line);
        }
      }
      continue;
    }
    if (u === 'INSERT') {
      let j = i + 1;
      if (tokens[j]?.upper === 'INTO') j += 1;
      if (tokens[j]?.upper === 'TABLE') continue;
      const target = tokens[j];
      if (isWord(target)) add(target.value, 'insert', t.line);
      continue;
    }
    if (u === 'UPDATE') {
      const target = tokens[i + 1];
      if (isWord(target)) add(target.value, 'update', t.line);
      continue;
    }
    if (u === 'MODIFY') {
      const target = tokens[i + 1];
      if (isWord(target)) add(target.value, 'modify', t.line);
      continue;
    }
    if (u === 'DELETE') {
      let j = i + 1;
      if (tokens[j]?.upper === 'FROM') j += 1;
      const target = tokens[j];
      if (isWord(target)) add(target.value, 'delete', t.line);
    }
  }
  out.sort((a, b) => a.line - b.line || a.table.localeCompare(b.table));
  return out;
}

function extractCalls(tokens: Token[]): CallEntry[] {
  const out: CallEntry[] = [];
  const seen = new Set<string>();
  const add = (kind: CallEntry['kind'], name: string, line: number): void => {
    const clean = name.trim();
    if (clean === '') return;
    const key = `${kind}:${clean}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, name: clean, line });
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word') continue;
    const u = t.upper;
    if (u === 'CALL' && tokens[i + 1]?.upper === 'FUNCTION') {
      const val = tokens[i + 2];
      if (val && (val.kind === 'string' || val.kind === 'word')) add('function', val.upper, t.line);
      continue;
    }
    if (u === 'CALL' && tokens[i + 1]?.upper === 'METHOD') {
      let j = i + 2;
      let name = '';
      const stop = new Set(['EXPORTING', 'IMPORTING', 'CHANGING', 'RECEIVING', 'TABLES', 'EXCEPTIONS', 'PARAMETER', 'PARAMETERS']);
      while (j < tokens.length) {
        const tok = tokens[j]!;
        if (tok.kind === 'word') {
          if (stop.has(tok.upper)) break;
          name += tok.value;
        } else if (tok.kind === 'punct' && (tok.value === '->' || tok.value === '=>' || tok.value === '?')) {
          name += tok.value;
        } else {
          break;
        }
        j += 1;
      }
      add('method', name.toUpperCase(), t.line);
      continue;
    }
    if (u === 'CALL' && tokens[i + 1]?.upper === 'TRANSFORMATION') {
      const val = tokens[i + 2];
      if (val && (val.kind === 'string' || val.kind === 'word')) add('transformation', val.upper, t.line);
      continue;
    }
    if (u === 'PERFORM') {
      const val = tokens[i + 1];
      if (isWord(val)) add('form', val.upper, t.line);
      continue;
    }
    if (u === 'SUBMIT') {
      const val = tokens[i + 1];
      if (val && (val.kind === 'string' || val.kind === 'word')) add('submit', val.upper, t.line);
      continue;
    }
    if (u === 'RAISE' && tokens[i + 1]?.upper === 'EVENT') {
      const val = tokens[i + 2];
      if (isWord(val)) add('event', val.upper, t.line);
      continue;
    }
    if (i + 3 < tokens.length && (tokens[i + 1]?.value === '->' || tokens[i + 1]?.value === '=>') && tokens[i + 2]?.kind === 'word' && tokens[i + 3]?.value === '(') {
      // obj->method( ) / class=>method( ) direct call
      const prev = tokens[i - 1];
      if (prev?.kind === 'word' && prev.upper === 'METHOD') continue;
      add('method', `${t.value}${tokens[i + 1]!.value}${tokens[i + 2]!.value}`.toUpperCase(), t.line);
    }
  }
  out.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return out;
}

function extractMessages(tokens: Token[]): MessageEntry[] {
  const out: MessageEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: MessageEntry): void => {
    const key = JSON.stringify(entry);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word' || t.upper !== 'MESSAGE') continue;
    const j = i + 1;
    const next = tokens[j];
    if (!next) continue;
    // MESSAGE ID <class> TYPE <type> NUMBER <num> / MESSAGE ... TYPE ... NUMBER ...
    if (next.kind === 'word' && (next.upper === 'ID' || next.upper === 'TYPE' || next.upper === 'NUMBER')) {
      const entry: MessageEntry = { line: t.line };
      for (let k = j; k < tokens.length && !isStatementEnd(tokens[k]); k += 1) {
        const w = tokens[k]!;
        if (w.kind !== 'word') continue;
        const v = tokens[k + 1];
        if (!v || (v.kind !== 'string' && v.kind !== 'word')) continue;
        if (w.upper === 'ID') entry.messageClass = v.upper;
        else if (w.upper === 'TYPE') entry.type = v.upper;
        else if (w.upper === 'NUMBER') entry.number = v.value;
      }
      if (entry.type || entry.number || entry.messageClass) add(entry);
      continue;
    }
    if (next.kind === 'string' || next.kind === 'template') {
      const entry: MessageEntry = { line: t.line, text: next.value };
      for (let k = j + 1; k < tokens.length && !isStatementEnd(tokens[k]); k += 1) {
        const w = tokens[k]!;
        if (w.kind !== 'word') continue;
        const v = tokens[k + 1];
        if (!v || (v.kind !== 'string' && v.kind !== 'word')) continue;
        if (w.upper === 'TYPE') entry.type = v.upper;
        else if (w.upper === 'NUMBER') entry.number = v.value;
        else if (w.upper === 'ID') entry.messageClass = v.upper;
      }
      add(entry);
      continue;
    }
    if (next.kind === 'word') {
      const m = /^([SEWIAXsewiax])(\d{3})$/.exec(next.value);
      if (!m) continue;
      const entry: MessageEntry = { line: t.line, type: m[1]!.toUpperCase(), number: m[2]! };
      if (tokens[j + 1]?.value === '(' && tokens[j + 2]?.kind === 'word' && tokens[j + 3]?.value === ')') {
        entry.messageClass = tokens[j + 2]!.upper;
      }
      add(entry);
    }
  }
  return out;
}

function extractAuthority(tokens: Token[]): AuthorityCheckEntry[] {
  const out: AuthorityCheckEntry[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word' || t.upper !== 'AUTHORITY-CHECK') continue;
    let j = i + 1;
    if (tokens[j]?.upper === 'OBJECT') j += 1;
    const objTok = tokens[j];
    if (!objTok || (objTok.kind !== 'string' && objTok.kind !== 'word')) continue;
    const object = objTok.upper;
    const fields: string[] = [];
    for (let k = j + 1; k < tokens.length && !isStatementEnd(tokens[k]); k += 1) {
      const w = tokens[k]!;
      if (w.kind === 'word' && w.upper === 'ID') {
        const v = tokens[k + 1];
        if (v && (v.kind === 'string' || v.kind === 'word')) fields.push(v.upper);
      }
    }
    out.push({ object, fields: [...new Set(fields)], line: t.line });
  }
  return out;
}

function extractIncludes(tokens: Token[]): IncludeEntry[] {
  const out: IncludeEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word' || t.upper !== 'INCLUDE') continue;
    const next = tokens[i + 1];
    if (!next) continue;
    if (next.kind === 'word' && ['TYPE', 'STRUCTURE', 'TYPE-POOL'].includes(next.upper)) continue;
    if (next.kind !== 'word' && next.kind !== 'string') continue;
    const key = `${next.upper}:${t.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: next.upper, line: t.line });
  }
  return out;
}

const PARAM_STOP_WORDS = new Set([
  'TYPE', 'LIKE', 'DEFAULT', 'SIGN', 'LOWER', 'UPPER', 'RANGE', 'FOR', 'OBLIGATORY', 'AS', 'CHECKBOX',
  'LISTBOX', 'MEMORY', 'ID', 'MODIF', 'NO-DISPLAY', 'VISIBLE', 'LENGTH', 'DECIMALS', 'VALUES', 'VALUE',
  'RADIOBUTTON', 'GROUP', 'USER-COMMAND', 'MATCHCODE', 'HELP', 'ADDITION', 'DYNAMIC', 'ROWS', 'COLUMNS',
]);

function extractParameters(tokens: Token[]): ParameterEntry[] {
  const out: ParameterEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.kind !== 'word' || (t.upper !== 'PARAMETERS' && t.upper !== 'SELECT-OPTIONS')) continue;
    const kind: ParameterEntry['kind'] = t.upper === 'PARAMETERS' ? 'parameter' : 'select-option';
    let j = i + 1;
    if (tokens[j]?.kind === 'punct' && tokens[j]?.value === ':') j += 1;
    let depth = 0;
    let segment: Token[] = [];
    const flush = (): void => {
      const first = segment.find((tok) => tok.kind === 'word' && !PARAM_STOP_WORDS.has(tok.upper) && tok.upper !== 'PARAMETERS' && tok.upper !== 'SELECT-OPTIONS');
      if (first) {
        const entry: ParameterEntry = { kind, name: first.upper, line: first.line };
        for (let k = 0; k < segment.length; k += 1) {
          const w = segment[k]!;
          if (w.kind !== 'word') continue;
          if (w.upper === 'TYPE' || w.upper === 'LIKE') {
            const chain = readChain(segment, k + 1);
            if (chain.value !== '') {
              entry.typeKind = w.upper as 'TYPE' | 'LIKE';
              entry.type = chain.value.toUpperCase();
            }
            break;
          }
          if (w.upper === 'FOR') {
            const chain = readChain(segment, k + 1);
            if (chain.value !== '') entry.for = chain.value.toUpperCase();
            break;
          }
        }
        const key = `${kind}:${entry.name}`;
        if (!seen.has(key)) { seen.add(key); out.push(entry); }
      }
      segment = [];
    };
    let k = j;
    for (; k < tokens.length; k += 1) {
      const tok = tokens[k]!;
      if (tok.kind === 'punct') {
        if (tok.value === '(') depth += 1;
        else if (tok.value === ')') depth = Math.max(0, depth - 1);
        if (depth === 0 && tok.value === ',') { flush(); continue; }
        if (depth === 0 && tok.value === '.') { flush(); break; }
      }
      segment.push(tok);
    }
    if (segment.length > 0 && k >= tokens.length) flush();
    i = k;
  }
  return out;
}

const ANALYZER_NOTE =
  'Source-level token scan (not the SAP compiler AST). Keywords inside comments/strings are ignored; dynamic SQL/CALL names are not resolved; MODIFY/DELETE targets may be internal tables.';

/** Extract deterministic source facts from ABAP source text. */
export function analyzeAbapSource(source: string): SourceFacts {
  const tokens = tokenize(source);
  return {
    stats: lineStats(source),
    structure: extractStructure(tokens),
    tables: extractTables(tokens),
    calls: extractCalls(tokens),
    messages: extractMessages(tokens),
    authorityChecks: extractAuthority(tokens),
    includes: extractIncludes(tokens),
    parameters: extractParameters(tokens),
    analyzer: { name: 'source-facts-v1', note: ANALYZER_NOTE },
  };
}
