import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { AdtClientWrapper } from '../../clients/adt-client.js';
import { CliError, printResult, type OutputMode } from '../../output/json.js';
import { resolveObject, getObjectParts, type ResolvedObject } from '../../core/resolve.js';
import type { ObjectPart } from '../../formats/object-parts.js';
import { isLocalPackageName, resolveTransport } from '../../core/transport.js';
import { pushObject } from './push-object.js';
import { requireWriteConfirmation } from '../../core/confirmation.js';
import { affObjectToken, buildFilename } from '../../formats/file-resolver.js';
import { fileExists, normalizeLineEndings, readAbapFile, writeAbapFile } from '../../formats/abap-source.js';
import { collectWarning } from '../../output/meta.js';
import { defaultSkeleton, getTemplate } from '../../formats/templates.js';
import type { CreatableTypeIds } from 'abap-adt-api';
import {
  createObjtypeFor,
  createUnsupportedReasonFor,
  isDdicSupportedType,
  isHttpSupportedType,
  isTranSupportedType,
  allSupportedTypes,
  maxNameLengthFor,
  packageNotApplicableFor,
  requiresFileFor,
  customNameValidationFor,
} from '../../types/registry.js';
import { runCreateFugrFunc } from './create-fugr-func.js';
import { createRouteFor } from './routing.js';
import { toOutputPath } from '../../core/path-output.js';
import { normalizeName, validateObjectName } from './object-name.js';

/** ADT objtype for source objects (e.g. 'CLAS/OC'); undefined for DDIC/HTTP/TRAN. */
export interface CreateTypeSpec {
  objtype: CreatableTypeIds;
}

export interface CreateOptions {
  package: string;
  description: string;
  tr?: string;
  /** false when --no-activate is passed (commander negated boolean) */
  activate?: boolean;
  template?: string;
  /** false when --no-pull is passed (commander negated boolean) */
  pull?: boolean;
  /** Replace an existing local file when pulling the new object back (default: keep it). */
  overwrite?: boolean;
  checkOnly?: boolean;
  audit?: boolean;
  yes?: boolean;
  /** DDIC abap-file-format JSON input path. */
  file?: string;
  /** With type FUGR: create a function module (FUGR/FF) inside the existing function group <name>. */
  func?: string;
  /** With type DEVC: software component of the new package (default: inherited from the super package). */
  softwareComponent?: string;
  /** With type DEVC: transport layer of the new package (default: inherited from the super package). */
  transportLayer?: string;
  /** With type DEVC: package type (development / main / structure; default development). */
  packageType?: string;
  /** With type SRVB: publish the service binding after activation. */
  publish?: boolean;
  /** With type SUSO: regenerate SAP_ALL/SAP_NEW after the write (explicit opt-in). */
  regenerateProfiles?: boolean;
}

export interface CreateLocalOptions {
  template?: string;
  dir: string;
}

export async function runCreate(type: string | undefined, name: string | undefined, opts: CreateOptions, mode: OutputMode): Promise<void> {
  if (!type) {
    throw new CliError('USAGE', "Missing required argument 'type'", {
      example: 'abap create CLAS ZCL_MY_CLASS --package ZPKG --description "desc"',
    });
  }
  if (!name) {
    throw new CliError('USAGE', "Missing required argument 'name'", {
      example: 'abap create CLAS ZCL_MY_CLASS --package ZPKG --description "desc"',
    });
  }
  const typeUpper = type.toUpperCase();
  // SM59 destinations (and any future `packageNotApplicable` type) live outside
  // the package/transport model: there is no package to record, so --package
  // must not be required. Their flows reject an explicit --package instead of
  // silently ignoring it.
  if (!opts.package && !packageNotApplicableFor(typeUpper)) {
    throw new CliError('USAGE', "Missing required option '--package <package>'", {
      example: 'abap create CLAS ZCL_MY_CLASS --package ZPKG --description "desc"',
    });
  }
  // When --file is provided the description is supplied via the JSON file
  // (works for any DDIC type, including deferred ones like TTYP).
  // Package-less types (SM59) do not take a --description requirement at all:
  // with no --file the actionable requires-file error below must win.
  if (!opts.description && !opts.file && !packageNotApplicableFor(typeUpper)) {
    throw new CliError('USAGE', "Missing required option '--description <desc>'", {
      example: 'abap create CLAS ZCL_MY_CLASS --package ZPKG --description "desc"',
    });
  }
  const objectName = normalizeName(name);
  // Data-driven fail-fast (registry `requiresFile`): DDIC / HTTP / TRAN /
  // TTYP / MSAG / DDLS have no skeleton path, so refuse BEFORE the write
  // confirmation prompt rather than asking for a confirmation that can only
  // end in a USAGE error.
  if (requiresFileFor(typeUpper) && !opts.file) {
    // SM59 (and any future package-less type) has no --package: keep the example
    // runnable instead of advertising a flag the flow rejects.
    const packageFlag = packageNotApplicableFor(typeUpper) ? '' : ' --package $TMP';
    throw new CliError('USAGE', `Type ${typeUpper} requires --file <path> with an abap-file-format JSON`, {
      example: `abap create ${typeUpper} ${objectName} --file src/${affObjectToken(objectName)}.${typeUpper.toLowerCase()}.json${packageFlag} --yes`,
    });
  }
  // Data-driven fail-fast (registry `createUnsupportedReason`): read-only AFF
  // types (ENHO / ENHS) cannot be created at all — reject before the write
  // confirmation and before any SAP round-trip, with the reason stated once.
  const createUnsupported = createUnsupportedReasonFor(typeUpper);
  if (createUnsupported) {
    throw new CliError('VALIDATION_ERROR', `Cannot create ${typeUpper}: ${createUnsupported}`, {
      type: typeUpper,
      object: objectName,
      nextSteps: [
        `Pull the existing object instead: abap pull ${objectName} --type ${typeUpper}`,
        'Maintain enhancement spots/implementations in Eclipse ADT/SEEF.',
      ],
    });
  }
  requireWriteConfirmation(
    'abap create',
    { ...opts, supportsDryRun: true },
    `abap create ${type ?? '<type>'} ${name ?? '<name>'} --package ${opts.package} --yes`,
  );
  const skipActivate = opts.activate === false;
  // Local fail-fast (zero SAP round-trip) before routing: an oversized or
  // illegal name must not reach SAP as a misleading OBJECT_NOT_FOUND.
  // DEVC has its own name rules (leading `$`, namespaced packages) and
  // validates inside its handler once the software component is known.
  // Types with composite TADIR keys validate the name in their own flow
  // (`customNameValidation`), because the generic rule only covers plain SAP
  // object names. SM59 names are RFCDEST CHAR 32 values with a wider character
  // set (`-`, `@`, `.` occur in real destinations), so its handler owns the
  // rule.
  if (typeUpper !== 'DEVC' && typeUpper !== 'SM59' && !customNameValidationFor(typeUpper)) {
    validateObjectName(objectName, undefined, maxNameLengthFor(typeUpper));
  }

  // Per-type create handlers (DDIC / HTTP / TRAN / TTYP / MSAG / DDLS / CDS
  // companions / ENQU / NROB) come from the explicit routing table.
  const route = createRouteFor(typeUpper);
  if (route?.kind === 'handler') {
    await route.run({ type: typeUpper, name: objectName, opts, mode });
    return;
  }

  // Function module (FUGR/FF) inside an existing function group: type FUGR,
  // <name> is the group, --func names the new module. Stays in the dispatcher
  // because it's a flag-driven sub-command, not a type-driven route.
  if (opts.func !== undefined) {
    if (typeUpper !== 'FUGR') {
      throw new CliError('INVALID_ARGUMENT', '--func <name> is only valid with type FUGR', {
        type: typeUpper,
        nextSteps: ['Use `abap create FUGR <group> --func <module>` to create a function module in an existing function group.'],
        example: `abap create FUGR ZFG_MY_GROUP --func ZFG_MY_GROUP_FF01 --package '$TMP' --description "..." --yes`,
      });
    }
    await runCreateFugrFunc(objectName, opts.func, opts, mode);
    return;
  }

  const spec = resolveType(type);
  const client = await AdtClientWrapper.create();

  // F-03: `--file` is accepted as a substitute for `--description`, but the ADT
  // path used to forward `opts.description` (undefined) into the create body,
  // where `encodeAttr(undefined)` threw a raw
  // `Cannot read properties of undefined (reading 'replace')`. Resolve the
  // description from the AFF payload before touching SAP.
  const description = await resolveCreateDescription(opts);

  // --check-only: validate the proposed object without creating it.
  if (opts.checkOnly) {
    const result = await client.validateNewObject({
      objtype: spec.objtype,
      objname: objectName,
      packagename: opts.package,
      description,
    } as Parameters<AdtClientWrapper['validateNewObject']>[0]);
    printResult(mode,
      { object: objectName, type: type.toUpperCase(), checkOnly: true, valid: result.success, issues: result.success ? [] : [result.SHORT_TEXT] },
      `Validation ${result.success ? 'passed' : 'failed'} for ${objectName} (no object created).`,
    );
    return;
  }

  let transport = await resolveTransport(
    client,
    opts.tr,
    client.getConfig().transport,
    // Local packages ($TMP, $CRW, ...) are transport-free; shell expansion and case variants included.
    { transportOptional: isLocalPackageName(opts.package ?? '$TMP') },
  );

  // Refuse to overwrite: create is a "new object" operation.
  await assertNotExists(client, objectName);

  try {
    await client.createObject({
      objtype: spec.objtype,
      name: objectName,
      parentName: opts.package,
      description,
      parentPath: `/sap/bc/adt/packages/${encodeURIComponent(opts.package)}`,
      transport,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError('CREATE_FAILED', `Failed to create ${type.toUpperCase()} ${objectName}: ${message}`, {
      object: objectName,
      type: type.toUpperCase(),
    });
  }

  // Locate the freshly created object and its main source part for skeleton write.
  const object = await resolveObject(client, objectName, type);
  const parts = await getObjectPartsForCreate(client, object, type.toUpperCase());
  const mainPart = parts.find((p) => p.subtype === 'main') ?? parts[0];
  if (!mainPart) {
    throw new CliError('SAP_ERROR', `No source part found for created object ${objectName}`, { object: objectName });
  }

  const templateName = opts.template;
  const template = templateName ? getTemplate(type, templateName) : undefined;
  if (templateName && !template) {
    throw new CliError('INVALID_ARGUMENT', `Unknown template '${templateName}' for type ${type.toUpperCase()}`, {
      nextSteps: [`List available templates: abap create ${type.toUpperCase()} <name> --help`],
    });
  }
  const skeleton = template ? template.skeleton(objectName) : defaultSkeleton(type, objectName);

  // --audit: capture the before-checksum (off by default).
  let checksum: string | undefined;
  if (opts.audit) {
    const before = await client.getObjectSource(mainPart.sourceUrl);
    checksum = String(before.length);
  }

  const usedTransport = await pushObject(
    client,
    { name: object.name, type: object.type, objectUrl: object.objectUrl },
    [{ subtype: mainPart.subtype, sourceUrl: mainPart.sourceUrl, content: skeleton }],
    { transport, checkOnly: false, activate: skipActivate ? false : true },
  );
  if (usedTransport) transport = usedTransport;

  // Create-then-pull default: write the local file so the agent has it.
  // FUGR must go through pullObject so the standard abap-file-format
  // layout is written (sapl/l<group>top/.func.* + .fugr.json), not a stale
  // single `<group>.fugr.abap` file the spec never defined.
  let localFile: string | undefined;
  if (opts.pull !== false) {
    if (type.toUpperCase() === 'FUGR') {
      const { pullObject } = await import('./pull-source.js');
      // F-04: never clobber an existing local draft. `skipExisting` turns a
      // conflicting file into a 'skipped' entry instead of OVERWRITE_REQUIRED,
      // which would fail the command *after* the SAP object was created.
      const pulled = await pullObject(
        client,
        { name: object.name, type: object.type, objectUrl: object.objectUrl },
        { dir: 'src', overwrite: opts.overwrite === true, skipExisting: opts.overwrite !== true },
      );
      for (const skippedPath of pulled.skipped) {
        collectWarning(
          'LOCAL_FILE_KEPT',
          `${toOutputPath(skippedPath)} already exists and was left untouched; the fresh SAP copy was not written. Re-run with --overwrite to replace it.`,
          { file: toOutputPath(skippedPath) },
        );
      }
      const kept = pulled.written[0] ?? pulled.skipped[0];
      if (kept) localFile = toOutputPath(kept);
    } else {
      const content = await client.getObjectSource(mainPart.sourceUrl);
      const filename = buildFilename(object.name, object.type, mainPart.subtype, '.abap');
      // F-04: use the exact layout `abap pull` writes
      // (flat src/<name>.<type>.<ext>) so create-then-pull and pull no
      // longer fork the same object into two different paths.
      const relPath = path.join('src', filename);
      const absPath = path.resolve(process.cwd(), relPath);
      if (opts.overwrite !== true && (await hasLocalDraft(absPath, content))) {
        // Keep the draft: it may be newer than what SAP just returned.
        collectWarning(
          'LOCAL_FILE_KEPT',
          `${toOutputPath(relPath)} already exists and was left untouched; the fresh SAP copy was not written. Re-run with --overwrite to replace it.`,
          { file: toOutputPath(relPath) },
        );
      } else {
        await writeAbapFile(absPath, content);
      }
      // Normalize to POSIX for the JSON output boundary (P0 — Windows path contract).
      localFile = toOutputPath(relPath);
    }
  }

  printResult(mode,
    {
      object: objectName,
      type: type.toUpperCase(),
      package: opts.package,
      description,
      transport,
      activated: skipActivate ? false : true,
      template: templateName,
      localFile,
      checksum,
    },
    `Created ${type.toUpperCase()} ${objectName} in ${opts.package}${skipActivate ? ' (not activated)' : ''} (${transport})`,
  );
}

/**
 * Whether the target path holds a local draft worth preserving: it exists, has
 * content, and differs from the freshly pulled SAP copy. A missing file, an
 * empty placeholder, or byte-identical content is not a draft (feedback F-04:
 * `create` used to reset a written implementation back to the 5-line skeleton).
 */
async function hasLocalDraft(absPath: string, freshContent: string): Promise<boolean> {
  if (!(await fileExists(absPath))) return false;
  try {
    const existing = normalizeLineEndings(await readAbapFile(absPath));
    if (existing.trim() === '') return false;
    return existing !== normalizeLineEndings(freshContent);
  } catch {
    // Unreadable: keep the file rather than risk destroying it.
    return true;
  }
}

/**
 * Resolve the object description for the ADT create path.
 *
 * `--file` is documented (and validated above) as an acceptable substitute for
 * `--description`: AFF payloads carry the description in `header.description`.
 * Before this fallback existed the value stayed `undefined` and the XML body
 * builder threw `Cannot read properties of undefined (reading 'replace')`,
 * surfaced as an opaque `CREATE_FAILED` (feedback F-03).
 */
async function resolveCreateDescription(opts: CreateOptions): Promise<string> {
  const direct = opts.description?.trim();
  if (direct) return direct;
  if (opts.file) {
    const fromFile = await descriptionFromAffFile(opts.file);
    if (fromFile) return fromFile;
  }
  throw new CliError(
    'USAGE',
    'Missing object description: pass --description <desc> or set "header.description" in the --file payload',
    {
      nextSteps: ['Add --description "..." to the command, or add a description to the AFF JSON header.'],
      example:
        "abap create PROG ZREPORT --file src/zreport/zreport.prog.json --package '$TMP' --description \"My report\" --yes",
    },
  );
}

/**
 * Read the description out of an AFF JSON payload: nested `header.description`
 * (canonical AFF) or a flat top-level `description` (the wire-flat DDIC shape).
 */
async function descriptionFromAffFile(file: string): Promise<string | undefined> {
  try {
    // Resolve against the workspace root explicitly: the rest of the create
    // flow treats paths as cwd-relative, and a bare `fs.readFile(relative)`
    // would silently resolve against the process cwd instead.
    const absPath = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
    const raw = await fs.readFile(absPath, 'utf8');
    const doc = JSON.parse(raw) as { description?: unknown; header?: { description?: unknown } };
    const candidate = doc?.header?.description ?? doc?.description;
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
  } catch {
    // Unreadable/invalid JSON: fall through to the USAGE error, which is far
    // more actionable than the former raw TypeError.
  }
  return undefined;
}

/**
 * Resolve the ADT objtype for a `create local` draft.
 *
 * Only consulted by `runCreateLocal` (the real `create` dispatcher routes
 * DDIC / HTTP / TRAN / TTYP / MSAG / DDLS to registry handlers before this is
 * reached). `create local` therefore supports exactly the four source-object
 * types that have skeleton templates: CLAS / INTF / PROG / FUGR.
 *
 * Note: `details.supported` intentionally lists `allSupportedTypes()` (the full
 * registry) rather than the `create local` subset — it is the catalogue agents
 * use to discover which types exist at all.
 */
export function resolveType(type: string): CreateTypeSpec {
  const t = type.toUpperCase();
  const supported = allSupportedTypes();
  // HTTP service / Transaction code / TTYP / MSAG / DDLS are all creatable via
  // `create <type> <name> --file <path>`; none of them has a local skeleton.
  if (isHttpSupportedType(t)) {
    throw new CliError(
      'TYPE_NOT_SUPPORTED',
      `Object type ${t} is an HTTP service; only \`abap create ${t} <name> --file <path>\` is supported (ICF route, not \`create local\`).`,
      { type: t, supported },
    );
  }
  if (isTranSupportedType(t)) {
    throw new CliError(
      'TYPE_NOT_SUPPORTED',
      `Object type ${t} is a transaction code; only \`abap create ${t} <name> --file <path>\` is supported (ICF route, not \`create local\`).`,
      { type: t, supported },
    );
  }
  const objtype = createObjtypeFor(t);
  if (!objtype) {
    throw new CliError(
      'TYPE_NOT_SUPPORTED',
      `Object type ${t} has no local skeleton. \`create local\` supports CLAS / INTF / PROG / FUGR only; create ${t} in SAP with \`abap create ${t} <name> --file <path>\`, or pull an existing object and edit it.`,
      { type: t, supported },
    );
  }
  return { objtype: objtype as CreatableTypeIds };
}

async function assertNotExists(client: AdtClientWrapper, objectName: string): Promise<void> {
  try {
    await resolveObject(client, objectName);
  } catch (error: unknown) {
    if (error instanceof CliError && error.code === 'OBJECT_NOT_FOUND') return;
    if (error instanceof CliError && error.code === 'AMBIGUOUS_OBJECT') {
      throw new CliError('OBJECT_EXISTS', `Object ${objectName} already exists`, { object: objectName });
    }
    throw error;
  }
  throw new CliError('OBJECT_EXISTS', `Object ${objectName} already exists`, { object: objectName });
}

/**
 * Get the source parts of a freshly created object. A new class may not be
 * readable via objectStructure yet on real SAP ("wrong input data"); for the
 * simple source objects (CLAS/INTF/PROG) the main source URL is a stable
 * `<objectUrl>/source/main` pattern, so fall back to it after a short retry.
 * FUGR needs objectStructure (different include layout) and is ready immediately.
 */
async function getObjectPartsForCreate(
  client: AdtClientWrapper,
  object: ResolvedObject,
  type: string,
): Promise<ObjectPart[]> {
  try {
    return await getObjectParts(client, object, 3, 400);
  } catch (error: unknown) {
    if (type === 'FUGR') throw error;
    return [{ subtype: 'main', sourceUrl: `${object.objectUrl.replace(/\/$/, '')}/source/main` }];
  }
}
