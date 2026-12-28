/**
 * Curated MCP tool catalog for `abap mcp`.
 *
 * The catalog is intentionally small and hand-curated (instead of generating a
 * tool per CLI command/option): every tool has a concise description, a typed
 * JSON Schema, and maps 1:1 to an existing CLI invocation. The MCP server is a
 * protocol adapter over the CLI contract — it never calls SAP directly, so the
 * agent-facing text output and `Error [<CODE>]:` failure lines stay identical
 * to running the CLI by hand.
 *
 * Access levels:
 *   - `read`: listed by default. May read SAP and write local workspace files
 *     (only `abap_pull` writes local AFF files).
 *   - `write`: only listed/callable when the server starts with `--allow-write`.
 */

export type McpToolAccess = 'read' | 'write';

export interface McpJsonSchemaProperty {
  type?: 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  default?: string | number | boolean;
  items?: { type: 'string' };
  additionalProperties?: boolean | { type: 'string' };
}

export interface McpInputSchema {
  type: 'object';
  properties: Record<string, McpJsonSchemaProperty>;
  required?: string[];
  additionalProperties: false;
}

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: McpInputSchema;
  annotations?: McpToolAnnotations;
  access: McpToolAccess;
  /** Build the argv passed to the `abap` CLI (without the node/entry prefix). */
  toArgs(input: Record<string, unknown>): string[];
}

/** Raised by a tool's `toArgs` when arguments are valid JSON but invalid together. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolInputError';
  }
}

export type ValidationResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; message: string };

/** Minimal JSON Schema validator covering the subset the catalog uses. */
export function validateInput(schema: McpInputSchema, input: unknown): ValidationResult {
  const args: unknown = input === undefined ? {} : input;
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return { ok: false, message: 'arguments must be a JSON object' };
  }
  const obj = args as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!(key in schema.properties)) {
      return { ok: false, message: `unknown argument "${key}"` };
    }
  }
  for (const key of schema.required ?? []) {
    if (!(key in obj) || obj[key] === undefined) {
      return { ok: false, message: `missing required argument "${key}"` };
    }
  }
  for (const [key, prop] of Object.entries(schema.properties)) {
    const value = obj[key];
    if (value === undefined) continue;
    const error = validateProperty(key, prop, value);
    if (error) return { ok: false, message: error };
  }
  return { ok: true, value: obj };
}

function validateProperty(key: string, prop: McpJsonSchemaProperty, value: unknown): string | undefined {
  switch (prop.type) {
    case 'string': {
      if (typeof value !== 'string') return `"${key}" must be a string`;
      if (prop.enum && !prop.enum.includes(value)) {
        return `"${key}" must be one of: ${prop.enum.join(', ')}`;
      }
      return undefined;
    }
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value) || (prop.type === 'integer' && !Number.isInteger(value))) {
        return `"${key}" must be an ${prop.type === 'integer' ? 'integer' : 'number'}`;
      }
      if (prop.minimum !== undefined && value < prop.minimum) return `"${key}" must be >= ${prop.minimum}`;
      if (prop.maximum !== undefined && value > prop.maximum) return `"${key}" must be <= ${prop.maximum}`;
      return undefined;
    }
    case 'boolean':
      return typeof value === 'boolean' ? undefined : `"${key}" must be a boolean`;
    case 'array': {
      if (!Array.isArray(value)) return `"${key}" must be an array`;
      if (value.length === 0) return `"${key}" must not be empty`;
      if (prop.items?.type === 'string' && value.some((item) => typeof item !== 'string')) {
        return `"${key}" must be an array of strings`;
      }
      return undefined;
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return `"${key}" must be an object`;
      }
      if (prop.additionalProperties && typeof prop.additionalProperties === 'object') {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          if (typeof v !== prop.additionalProperties.type) {
            return `"${key}.${k}" must be a ${prop.additionalProperties.type}`;
          }
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Schema + argv helpers
// ---------------------------------------------------------------------------

const str = (description: string, extra: Partial<McpJsonSchemaProperty> = {}): McpJsonSchemaProperty => ({
  type: 'string',
  description,
  ...extra,
});
const int = (description: string, extra: Partial<McpJsonSchemaProperty> = {}): McpJsonSchemaProperty => ({
  type: 'integer',
  description,
  ...extra,
});
const bool = (description: string, extra: Partial<McpJsonSchemaProperty> = {}): McpJsonSchemaProperty => ({
  type: 'boolean',
  description,
  ...extra,
});
const enumOf = (description: string, values: readonly string[]): McpJsonSchemaProperty => ({
  type: 'string',
  description,
  enum: values,
});

function addOpt(argv: string[], flag: string, value: unknown): void {
  if (typeof value === 'string' && value.length > 0) argv.push(flag, value);
  else if (typeof value === 'number') argv.push(flag, String(value));
}
function addBool(argv: string[], flag: string, value: unknown): void {
  if (value === true) argv.push(flag);
}
function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => String(v)) : [];
}
function requireString(input: Record<string, unknown>, key: string, context: string): string {
  const value = input[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new ToolInputError(`"${key}" is required for ${context}`);
  }
  return value;
}

const READ_ONLY: McpToolAnnotations = { readOnlyHint: true, openWorldHint: true };
const MUTATING: McpToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };
const DESTRUCTIVE: McpToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };

// ---------------------------------------------------------------------------
// Tool catalog
// ---------------------------------------------------------------------------

export const MCP_TOOLS: readonly McpTool[] = [
  // ----- Read-only tools (default) -----------------------------------------
  {
    name: 'abap_whoami',
    description:
      'Show the SAP identity reported by the system for the workspace connection (user, SID, client, server, ABAP release). Requires the bundled ICF service.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: () => ['whoami'],
  },
  {
    name: 'abap_search',
    description:
      'Search repository objects by name pattern (wildcards like ZCL_*), optionally filtered by ADT object type or package. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Name pattern, e.g. ZCL_ORDER* (supports * wildcard)'),
        type: str('ADT object type filter, e.g. CLAS, PROG, TABL, DDLS, FUGR'),
        package: str('Filter by package (e.g. $TMP, ZDEV)'),
        exact: bool('Exact name match (cannot combine with fuzzy)'),
        fuzzy: bool('Substring match (default behaviour)'),
        limit: int('Maximum results per page (default 20)', { minimum: 1 }),
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['search', String(input.query)];
      addOpt(argv, '--type', input.type);
      addOpt(argv, '--package', input.package);
      addBool(argv, '--exact', input.exact);
      addBool(argv, '--fuzzy', input.fuzzy);
      addOpt(argv, '--limit', input.limit);
      return argv;
    },
  },
  {
    name: 'abap_inspect',
    description:
      'Inspect one object: metadata, structure, includes, transport lock, package, activation state, versions, or flattened class/interface symbols. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('Object name, e.g. ZCL_ORDER or ZTAB_ORDERS'),
        structure: bool('Include object structure elements'),
        includes: bool('Include class include parts'),
        locks: bool('Include transport ownership'),
        package: bool('Include the package name'),
        activation: bool('Check active vs latest source (stale activation)'),
        versions: bool('Read version history'),
        include: enumOf('Source part for --versions', ['main', 'definitions', 'implementations', 'macros', 'testclasses']),
        limit: int('Max version entries with --versions (default 50)', { minimum: 1 }),
        symbols: bool('Flatten class/interface structure into symbols'),
      },
      required: ['object'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['inspect', String(input.object)];
      addBool(argv, '--structure', input.structure);
      addBool(argv, '--includes', input.includes);
      addBool(argv, '--locks', input.locks);
      addBool(argv, '--package', input.package);
      addBool(argv, '--activation', input.activation);
      addBool(argv, '--versions', input.versions);
      addOpt(argv, '--include', input.include);
      addOpt(argv, '--limit', input.limit);
      addBool(argv, '--symbols', input.symbols);
      return argv;
    },
  },
  {
    name: 'abap_pull',
    description:
      'Download SAP objects to local abap-file-format (AFF) files in the workspace (src/ by default). Provide object, package, or tr. Writes local files only; does not modify SAP.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('Object name to pull, e.g. ZCL_ORDER'),
        type: str('Object type code (CLAS, PROG, TABL, ...)'),
        package: str('Pull every object in this package'),
        tr: str('Pull every object bound to this transport request'),
        dir: str('Output directory (default src/)'),
        overwrite: bool('Replace existing local files with different content'),
        textpool: bool('Also pull text elements (.texts/.selections/.headings.<lang>.properties)'),
        includeTests: bool('Include the testclasses source part'),
        includeAllParts: bool('Include every source-code part'),
        active: bool('Pull the active version instead of the latest version'),
        remote: str('Pull the active version from a remote system (TMS RFC destination id)'),
      },
      additionalProperties: false,
    },
    annotations: MUTATING,
    access: 'read',
    toArgs: (input) => {
      const argv = ['pull'];
      if (typeof input.object === 'string' && input.object.length > 0) argv.push(input.object);
      addOpt(argv, '--type', input.type);
      addOpt(argv, '--package', input.package);
      addOpt(argv, '--tr', input.tr);
      addOpt(argv, '--dir', input.dir);
      addBool(argv, '--overwrite', input.overwrite);
      addBool(argv, '--textpool', input.textpool);
      addBool(argv, '--include-tests', input.includeTests);
      addBool(argv, '--include-all-parts', input.includeAllParts);
      addBool(argv, '--active', input.active);
      addOpt(argv, '--remote', input.remote);
      return argv;
    },
  },
  {
    name: 'abap_status',
    description:
      'Show which local workspace objects differ from SAP (changed parts, remote-only, local-only). Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        remoteOnly: bool('Objects on SAP but not locally'),
        localOnly: bool('Objects locally but not on SAP'),
        all: bool('Include unchanged objects'),
        since: str('Only files modified since date (YYYY-MM-DD or ISO datetime)'),
        limit: int('Max result count', { minimum: 1 }),
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['status'];
      addBool(argv, '--remote-only', input.remoteOnly);
      addBool(argv, '--local-only', input.localOnly);
      addBool(argv, '--all', input.all);
      addOpt(argv, '--since', input.since);
      addOpt(argv, '--limit', input.limit);
      return argv;
    },
  },
  {
    name: 'abap_diff',
    description:
      'Compare local workspace files against SAP and show per-part differences. Use file for one file or all for the whole workspace. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        file: str('Local file to compare, e.g. src/zcl_order.clas.abap'),
        all: bool('Compare the whole workspace'),
        remote: bool('Remote-only differences'),
        localOnly: bool('Local-only differences'),
        limit: int('Result bound', { minimum: 1 }),
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['diff'];
      if (typeof input.file === 'string' && input.file.length > 0) argv.push(input.file);
      addBool(argv, '--all', input.all);
      addBool(argv, '--remote', input.remote);
      addBool(argv, '--local-only', input.localOnly);
      addOpt(argv, '--limit', input.limit);
      return argv;
    },
  },
  {
    name: 'abap_select',
    description:
      'Query rows from an ABAP table or view (SE16N equivalent) through the bundled ICF service. Supports fields, where filter, order-by, limit/offset and group-by aggregation. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        table: str('Table or view name, e.g. ZTAB_ORDERS'),
        fields: str('Comma-separated field names to project (omit for all)'),
        where: str(
          "Filter: FIELD OP VALUE joined by AND; ops = <> > >= < <= LIKE; strings in single quotes, dates 'YYYYMMDD'",
        ),
        limit: int('Max rows returned (1-10000, default 100)', { minimum: 1, maximum: 10000 }),
        offset: int('Row offset for pagination (0-100000, default 0)', { minimum: 0, maximum: 100000 }),
        orderBy: str('Comma-separated FIELD:ASC|DESC pairs, e.g. "ID:ASC,AMOUNT:DESC"'),
        groupBy: str('Aggregate: one row per distinct value of this field plus CNT'),
        countOnly: bool('Return only the matching row count'),
      },
      required: ['table'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['select', '--table', String(input.table)];
      addOpt(argv, '--fields', input.fields);
      addOpt(argv, '--where', input.where);
      addOpt(argv, '--limit', input.limit);
      addOpt(argv, '--offset', input.offset);
      addOpt(argv, '--order-by', input.orderBy);
      addOpt(argv, '--group-by', input.groupBy);
      addBool(argv, '--count-only', input.countOnly);
      return argv;
    },
  },
  {
    name: 'abap_fields',
    description:
      'List DDIC fields of a table/view, or reverse-lookup tables containing given field names (--find). Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        table: str('Table or view name (required unless find is given)'),
        find: str('Reverse lookup: comma-separated field names, e.g. MANDT,BUKRS'),
        any: bool('With find: match ANY listed field (default ALL)'),
        tabclass: str('With find: restrict to DDIC table class (TRANSP, VIEW, INTTAB)'),
        limit: int('Max matches for find (default 200)', { minimum: 1 }),
        withText: bool('With find: include DDIC short texts'),
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['fields'];
      const table = typeof input.table === 'string' && input.table.length > 0 ? input.table : undefined;
      const find = typeof input.find === 'string' && input.find.length > 0 ? input.find : undefined;
      if (!table && !find) throw new ToolInputError('provide either "table" or "find"');
      if (table) argv.push(table);
      addOpt(argv, '--find', find);
      addBool(argv, '--any', input.any);
      addOpt(argv, '--tabclass', input.tabclass);
      addOpt(argv, '--limit', input.limit);
      addBool(argv, '--with-text', input.withText);
      return argv;
    },
  },
  {
    name: 'abap_check',
    description:
      'Validate ABAP source: syntax (SAP syntax check), content (local-only validation), or atc (SAP ATC run; requires variant). Targets are local files or --all / --changed. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: enumOf('Check mode (default syntax)', ['syntax', 'content', 'atc']),
        files: {
          type: 'array',
          description: 'Local files to check, e.g. ["src/zcl_order.clas.abap"]',
          items: { type: 'string' },
        },
        all: bool('Check all .abap files under the source directory'),
        changed: bool('Check only files changed since the SAP version'),
        strict: bool('Treat warnings as failures'),
        variant: str('ATC check variant (required for mode atc)'),
        out: str('With mode atc: persist raw ATC worklist to this file'),
        docs: bool('With mode atc: include each finding\'s documentation text'),
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const mode = typeof input.mode === 'string' ? input.mode : 'syntax';
      const argv = ['check', mode, ...stringArray(input.files)];
      addBool(argv, '--all', input.all);
      addBool(argv, '--changed', input.changed);
      addBool(argv, '--strict', input.strict);
      addOpt(argv, '--variant', input.variant);
      addOpt(argv, '--out', input.out);
      addBool(argv, '--docs', input.docs);
      return argv;
    },
  },
  {
    name: 'abap_test',
    description:
      'Run ABAP Unit tests for a class or program and return the summary and failing tests. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('Class or program name, e.g. ZCL_ORDER'),
        type: str('Object type filter for name resolution (CLAS, PROG, ...)'),
        risk: str('Comma-separated risk levels: harmless, dangerous, critical (default harmless)'),
        duration: str('Comma-separated duration levels: short, medium, long (default short)'),
        all: bool('Run all risk and duration levels'),
        strict: bool('Treat warnings as failures'),
      },
      required: ['object'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['test', String(input.object)];
      addOpt(argv, '--type', input.type);
      addOpt(argv, '--risk', input.risk);
      addOpt(argv, '--duration', input.duration);
      addBool(argv, '--all', input.all);
      addBool(argv, '--strict', input.strict);
      return argv;
    },
  },
  {
    name: 'abap_where_used',
    description: 'Find direct references to an ABAP object before changing it. Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('SAP object name, e.g. ZCL_ORDER'),
        type: str('Target object type'),
        refType: str('Filter references by object type'),
        package: str('Filter references by package'),
        limit: int('Max returned references', { minimum: 1 }),
      },
      required: ['object'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const argv = ['where-used', String(input.object)];
      addOpt(argv, '--type', input.type);
      addOpt(argv, '--ref-type', input.refType);
      addOpt(argv, '--package', input.package);
      addOpt(argv, '--limit', input.limit);
      return argv;
    },
  },
  {
    name: 'abap_transport',
    description:
      'Inspect transport requests: action list (open requests), show (request details), resolve (which transport owns an object), check (which transport would record an object change). Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        action: enumOf('Action to perform', ['list', 'show', 'resolve', 'check']),
        request: str('Transport request number (for show)'),
        object: str('Object name (for resolve or check)'),
        package: str('Target package (for check)'),
        open: bool('For list: only open (unreleased) requests'),
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    access: 'read',
    toArgs: (input) => {
      const action = String(input.action);
      const argv = ['transport', action];
      if (action === 'list') {
        addBool(argv, '--open', input.open);
      } else if (action === 'show') {
        argv.push(requireString(input, 'request', 'action "show"'));
      } else if (action === 'resolve') {
        argv.push(requireString(input, 'object', 'action "resolve"'));
      } else if (action === 'check') {
        argv.push(requireString(input, 'object', 'action "check"'));
        addOpt(argv, '--package', input.package);
      }
      return argv;
    },
  },

  // ----- Write / execute tools (require --allow-write) ---------------------
  {
    name: 'abap_push',
    description:
      'Write local AFF files to SAP: lock, write, syntax check, activate, unlock. Pass files, or all for the whole workspace. Use abap_check first. Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          description: 'Local files to push, e.g. ["src/zcl_order.clas.abap"]',
          items: { type: 'string' },
        },
        all: bool('Push all files under the source directory'),
        tr: str('Transport request override for unbound objects'),
        checkOnly: bool('Syntax check only; do not activate'),
        dryRun: bool('Plan only; no mutating SAP calls'),
        noActivate: bool('Write without syntax check or activation'),
        atomic: bool('Validate all files first; write nothing if any file fails validation'),
        failFast: bool('Stop at the first failing file'),
      },
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    access: 'write',
    toArgs: (input) => {
      const files = stringArray(input.files);
      const argv = ['push', ...files];
      addBool(argv, '--all', input.all);
      addOpt(argv, '--tr', input.tr);
      addBool(argv, '--check-only', input.checkOnly);
      addBool(argv, '--dry-run', input.dryRun);
      addBool(argv, '--no-activate', input.noActivate);
      addBool(argv, '--atomic', input.atomic);
      addBool(argv, '--fail-fast', input.failFast);
      argv.push('--yes');
      return argv;
    },
  },
  {
    name: 'abap_create',
    description:
      'Create and activate a new ABAP object (CLAS, INTF, PROG, FUGR, DDIC, CDS/RAP, ...). File-backed types need file pointing to an AFF document; checkOnly validates without creating. Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        type: str('Object type code, e.g. CLAS, PROG, TABL, DDLS'),
        name: str('Object name, e.g. ZCL_ORDER'),
        package: str('Target SAP package (e.g. $TMP, ZDEV)'),
        description: str('Object description'),
        tr: str('Transport request number'),
        file: str('Path to a local AFF file (required for file-backed types)'),
        template: str('Skeleton template name (CLAS/PROG)'),
        checkOnly: bool('Validate without creating'),
        noActivate: bool('Create without activating'),
      },
      required: ['type', 'name'],
      additionalProperties: false,
    },
    annotations: MUTATING,
    access: 'write',
    toArgs: (input) => {
      const argv = ['create', String(input.type), String(input.name)];
      addOpt(argv, '--package', input.package);
      addOpt(argv, '--description', input.description);
      addOpt(argv, '--tr', input.tr);
      addOpt(argv, '--file', input.file);
      addOpt(argv, '--template', input.template);
      addBool(argv, '--check-only', input.checkOnly);
      addBool(argv, '--no-activate', input.noActivate);
      argv.push('--yes');
      return argv;
    },
  },
  {
    name: 'abap_delete',
    description:
      'Permanently delete an ABAP object from SAP (requires type and tr for transportable objects). Irreversible; requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('Object name, e.g. ZCL_ORDER'),
        type: str('Object type code, e.g. CLAS, PROG'),
        tr: str('Transport request number (required for non-local packages)'),
        regenerateProfiles: bool('With type SUSO: regenerate SAP_ALL/SAP_NEW after delete'),
      },
      required: ['object', 'type'],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    access: 'write',
    toArgs: (input) => {
      const argv = ['delete', String(input.object), '--type', String(input.type)];
      addOpt(argv, '--tr', input.tr);
      addBool(argv, '--regenerate-profiles', input.regenerateProfiles);
      argv.push('--yes');
      return argv;
    },
  },
  {
    name: 'abap_activate',
    description: 'Activate all inactive items of an ABAP object (repair stale activation). Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        object: str('Object name, e.g. ZCL_ORDER'),
        type: str('Object type code to disambiguate same-prefix names'),
      },
      required: ['object'],
      additionalProperties: false,
    },
    annotations: MUTATING,
    access: 'write',
    toArgs: (input) => {
      const argv = ['activate', String(input.object)];
      addOpt(argv, '--type', input.type);
      argv.push('--yes');
      return argv;
    },
  },
  {
    name: 'abap_run',
    description:
      'Execute an ABAP class (classrun) or a PUBLIC STATIC method in SAP and return stdout/exit code. May have side effects in SAP. Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        className: str('Class name, e.g. ZCL_ORDER'),
        method: str('PUBLIC STATIC method to call (runs via the bundled ICF runner)'),
        args: { type: 'object', description: 'Method arguments object (JSON), default {}' },
        timeoutMs: int('Execution timeout in ms (100-600000, default 30000)', { minimum: 100, maximum: 600000 }),
        dryRun: bool('Print the request envelope without executing'),
      },
      required: ['className'],
      additionalProperties: false,
    },
    annotations: MUTATING,
    access: 'write',
    toArgs: (input) => {
      const argv = ['run', String(input.className)];
      addOpt(argv, '--method', input.method);
      if (typeof input.args === 'object' && input.args !== null) {
        argv.push('--args', JSON.stringify(input.args));
      }
      addOpt(argv, '--timeout', input.timeoutMs);
      addBool(argv, '--dry-run', input.dryRun);
      return argv;
    },
  },
  {
    name: 'abap_run_report',
    description:
      'Execute an activated REPORT in SAP and return its list output (raw, tsv or csv). May have side effects in SAP. Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        report: str('Executable program name, e.g. ZR_ORDER_LIST'),
        variant: str('Selection variant name'),
        params: {
          type: 'object',
          description: 'Selection-screen parameters as { NAME: "VALUE" } pairs',
          additionalProperties: { type: 'string' },
        },
        format: enumOf('Output format (default raw)', ['raw', 'tsv', 'csv']),
      },
      required: ['report'],
      additionalProperties: false,
    },
    annotations: MUTATING,
    access: 'write',
    toArgs: (input) => {
      const argv = ['run-report', String(input.report)];
      addOpt(argv, '--variant', input.variant);
      if (typeof input.params === 'object' && input.params !== null) {
        for (const [name, value] of Object.entries(input.params as Record<string, string>)) {
          argv.push('--param', `${name}=${value}`);
        }
      }
      addOpt(argv, '--format', input.format);
      return argv;
    },
  },
  {
    name: 'abap_transport_write',
    description:
      'Modify transport requests: action create (new request), assign (attach an object to a request), release (release a request; irreversible without ignore flags). Requires --allow-write.',
    inputSchema: {
      type: 'object',
      properties: {
        action: enumOf('Action to perform', ['create', 'assign', 'release']),
        description: str('For create: transport description'),
        package: str('For create: target package (default $TMP)'),
        object: str('For assign: object name'),
        request: str('Transport request number (for assign or release)'),
        ignoreLocks: bool('For release: release even if objects are locked by others'),
        ignoreAtc: bool('For release: release even if ATC reports findings'),
        dryRun: bool('Plan only; no mutating SAP calls'),
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
    access: 'write',
    toArgs: (input) => {
      const action = String(input.action);
      const argv = ['transport', action];
      if (action === 'create') {
        argv.push(requireString(input, 'description', 'action "create"'));
        addOpt(argv, '--package', input.package);
      } else if (action === 'assign') {
        argv.push(requireString(input, 'object', 'action "assign"'));
        argv.push('--tr', requireString(input, 'request', 'action "assign"'));
      } else if (action === 'release') {
        argv.push(requireString(input, 'request', 'action "release"'));
        addBool(argv, '--ignore-locks', input.ignoreLocks);
        addBool(argv, '--ignore-atc', input.ignoreAtc);
      }
      addBool(argv, '--dry-run', input.dryRun);
      argv.push('--yes');
      return argv;
    },
  },
];

export const MCP_TOOL_NAMES = MCP_TOOLS.map((tool) => tool.name);

export function findTool(name: string): McpTool | undefined {
  return MCP_TOOLS.find((tool) => tool.name === name);
}

/** Tools visible to the client for the given server mode. */
export function toolsForMode(allowWrite: boolean): readonly McpTool[] {
  return allowWrite ? MCP_TOOLS : MCP_TOOLS.filter((tool) => tool.access === 'read');
}

/** MCP `tools/list` descriptor shape (omits internal fields). */
export function toolDescriptor(tool: McpTool): Record<string, unknown> {
  const descriptor: Record<string, unknown> = {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  };
  if (tool.annotations) descriptor.annotations = tool.annotations;
  return descriptor;
}
