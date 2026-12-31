/**
 * Single source of truth for supported object types.
 *
 * Replaces the legacy type registries:
 *   - flows/create-types.ts#TYPE_MAP (type → ADT objtype for source objects)
 *   - formats/{ddic,http,transport}/json.ts#*_SUPPORTED_TYPES (DDIC/ICF type sets)
 *
 * Local artifact paths are not registered here: abap-file-format artifacts are
 * written flat (`<rootDir>/<name>.<type>.<ext>`), so there is no type →
 * subdirectory mapping anymore.
 */

export type ObjectSource = 'ADT' | 'ICF';

export interface ObjectTypeEntry {
  /** User-facing type code (uppercase, e.g. "CLAS", "TABL"). */
  type: string;
  /** Routing strategy for SAP communication. */
  source: ObjectSource;
  /** ADT objtype for source objects (CLAS/INTF/PROG/FUGR); undefined for DDIC/HTTP/TRAN. */
  createObjtype?: string;
  /**
   * `abap create <type>` can only run against an abap-file-format JSON input
   * (`--file <path>`); there is no skeleton path for these types. Drives the
   * dispatcher's fail-fast check and the `create --schema` contract, so the
   * requirement lives in exactly one place.
   */
  requiresFile?: boolean;
  /**
   * AFF schema filename (relative to mirror root/<type>/). Default: `<type>-v1.json`.
   * STRU records `tabl-v1.json` to share the TABL schema.
   * Optional here because the registry predates the validator; populated lazily.
   */
  affSchemaFile?: string;
  /** dual-channel capability (ICF fallback + ECC support). */
  channel?: ChannelCapability;
  /**
   * SAP-side object-name length limit when it differs from the generic 30.
   * Application-job names are 40 characters (typestructure OBJNAME_MAXLENGTH),
   * so the shared `validateObjectName` fail-fast would otherwise reject legal
   * names before the type-specific flow runs.
   */
  maxNameLength?: number;
  /**
   * Why `abap push` cannot send this type's local artifact to SAP. Present only
   * for read-only types; the push flow turns it into `TYPE_NOT_SUPPORTED` with
   * this text so the limitation is stated in one place.
   */
  pushUnsupportedReason?: string;
  /**
   * True when the object type lives outside the package/transport model: SM59
   * destinations are client-independent entries in the system table RFCDES, so
   * they have no TADIR object, no package and cannot be transported. `create`
   * must not require `--package` for such types, and the flows reject an
   * explicit `--package` / `--tr` instead of silently dropping it.
   */
  packageNotApplicable?: boolean;
  /**
   * The type's object names do not follow the generic SAP
   * `[A-Z0-9_]+` / namespaced shape (e.g. a composite TADIR key); the type
   * flow validates the name itself and `abap create` skips the generic
   * `validateObjectName` fail-fast.
   */
  customNameValidation?: boolean;
  /**
   * Generic AFF object channel: the local state is the official AFF document
   * of the object (`<object-token>.<type-lower>.json`, written verbatim as SAP
   * serializes it). The transport is type-specific:
   *
   *   - `'adt-blue'` — ADT blueSource resource whose `source/main` *is* the AFF
   *     JSON (same create/pull/push/delete pattern as SAJC/SAJT); plain ADT
   *     lock/corrNr semantics.
   *   - `'icf'` — bundled ICF `/aff/<TYPE>/<NAME>` endpoint, currently read-only
   *     (pull) for the types served by SAP's AFF reference framework without a
   *     write/delete implementation.
   *
   * The flag is the single switch the routing rows, the flows, the delete
   * coordinator and the push deduper read.
   */
  affChannel?: AffChannel;
  /**
   * Why `abap create` cannot run for this type (read-only types only). The
   * dispatcher turns it into `TYPE_NOT_SUPPORTED` with this text so the
   * limitation is stated in one place (mirrors `pushUnsupportedReason`).
   */
  createUnsupportedReason?: string;
  /** Why `abap delete` cannot run for this type (read-only types only). */
  deleteUnsupportedReason?: string;
}

/** Transport channel of a generic AFF object type. */
export type AffChannel = 'adt-blue' | 'icf';

/** per-type capability hints for channel-detect. */
export interface ChannelCapability {
  /** Type code routed to detect-channel / ICF fallback when ADT is absent. */
  icfFallback: boolean;
  /** Whether ECC releases (EHP5+) carry the type at all. DDLS = no, full stop. */
  eccSupported: boolean;
  /** Human-readable reason for the fallback (consumed by `data.fallbackReason`). */
  fallbackReason?: 'ECC_EHP6_NO_ADT_TABLETYPE' | 'ECC_EHP6_NO_ADT_MESSAGECLASS';
}

/** Single registry; iterated in `allSupportedTypes()` for deterministic order. */
export const TYPE_REGISTRY: readonly ObjectTypeEntry[] = [
  // Source objects (ADT)
  { type: 'CLAS', source: 'ADT', createObjtype: 'CLAS/OC', affSchemaFile: 'clas-v1.json' },
  { type: 'INTF', source: 'ADT', createObjtype: 'INTF/OI', affSchemaFile: 'intf-v1.json' },
  { type: 'PROG', source: 'ADT', createObjtype: 'PROG/P', affSchemaFile: 'prog-v1.json' },
  { type: 'FUGR', source: 'ADT', createObjtype: 'FUGR/F', affSchemaFile: 'fugr-v1.json' },
  // Package (DEVC) — a single ADT resource with no source include. Create and
  // pull use dedicated handlers (flows/edit/{create,pull}-devc.ts); ADT has no
  // package update endpoint, so push is rejected with the registry's reason.
  {
    type: 'DEVC',
    source: 'ADT',
    affSchemaFile: 'devc-v1.json',
    pushUnsupportedReason:
      'ADT exposes packages read-only after creation (PUT /sap/bc/adt/packages/<name> is rejected by the resource controller); change the package in SAP GUI or delete and recreate it',
  },
  // DDIC objects (ICF) — STRU reuses TABL's schema.
  { type: 'TABL', source: 'ICF', affSchemaFile: 'tabl-v1.json', requiresFile: true },
  { type: 'STRU', source: 'ICF', affSchemaFile: 'tabl-v1.json', requiresFile: true },
  { type: 'DOMA', source: 'ICF', affSchemaFile: 'doma-v1.json', requiresFile: true },
  { type: 'DTEL', source: 'ICF', affSchemaFile: 'dtel-v1.json', requiresFile: true },
  // ENQU (lock object) and NROB (number range object) — both DDIC
  // routed through ICF (NROB has no abap-adt-api endpoint; ENQU is included
  // here so the SAP-side ICF dispatch has a single /ddic/* entry to extend).
  // NROB keeps `source: 'ADT'` for the metadata (pull is ADT-primary with an
  // ICF fallback — see flows/edit/pull-nrob.ts); the `channel.fallbackReason`
  // block was previously declared but never read, so it was dropped on
  // 2026-09-17. pull-nrob.ts hardcodes the literal reason
  // string, so the registry cleanup is safe.
  { type: 'ENQU', source: 'ICF', affSchemaFile: 'enqu-v1.json', requiresFile: true },
  // Database view (SE11 view). Upstream abap-file-formats has no view
  // schema, so `view-v1.json` is a local extension (see schema/README.md).
  { type: 'VIEW', source: 'ICF', affSchemaFile: 'view-v1.json', requiresFile: true },
  // Search help (SE11 search help). Upstream AFF has no SHLP schema, so
  // `shlp-v1.json` is a local extension (see schema/README.md).
  { type: 'SHLP', source: 'ICF', affSchemaFile: 'shlp-v1.json', requiresFile: true },
  // Application job definition (SM36). Upstream AFF has no JOBD schema and the
  // reference releases expose no ADT resource, so `jobd-v1.json` is a local
  // extension served by the bundled ICF service (`/jobd/<name>`).
  { type: 'JOBD', source: 'ICF', affSchemaFile: 'jobd-v1.json', requiresFile: true, maxNameLength: 32 },
  // Authorization-object family — no ADT resource and no AFF handler on the
  // reference releases, so each type is a hand-written ICF route
  // (`/auth/<sub>/<name>`) ported from the abapGit handlers. The local file is
  // an AFF-shaped JSON document (upstream auth/suso/sush schemas where the
  // field model fits, local extensions for susc/sucu).
  { type: 'AUTH', source: 'ICF', affSchemaFile: 'auth-v1.json', requiresFile: true, maxNameLength: 30, customNameValidation: true },
  { type: 'SUSC', source: 'ICF', affSchemaFile: 'susc-v1.json', requiresFile: true, maxNameLength: 4, customNameValidation: true },
  { type: 'SUCU', source: 'ICF', affSchemaFile: 'sucu-v1.json', requiresFile: true, customNameValidation: true },
  { type: 'SUSH', source: 'ICF', affSchemaFile: 'sush-v1.json', requiresFile: true, customNameValidation: true },
  { type: 'SUSO', source: 'ICF', affSchemaFile: 'suso-v1.json', requiresFile: true, maxNameLength: 10 },
  { type: 'NROB', source: 'ADT', affSchemaFile: 'nrob-v1.json', requiresFile: true },
  // HTTP service (SICF node) via ICF. originally wrote a local
  // skeleton when --file was absent; that path was removed (refactor decision
  // 1A) to match DDIC/DDLS, so HTTP now requires --file too.
  { type: 'HTTP', source: 'ICF', affSchemaFile: 'http-v1.json', requiresFile: true },
  // Transaction code (SE93) via ICF
  { type: 'TRAN', source: 'ICF', affSchemaFile: 'tran-v1.json', requiresFile: true },
  // SM59 HTTP destination (RFCTYPE='G') via ICF `/sm59/<name>`. Upstream AFF
  // has no SM59 format, so `sm59-v1.json` is a local extension. Destinations
  // are client-independent system-table entries (RFCDES): no TADIR object, no
  // package, no transport path, hence `packageNotApplicable`. RFCDEST is CHAR 32.
  {
    type: 'SM59',
    source: 'ICF',
    affSchemaFile: 'sm59-v1.json',
    requiresFile: true,
    maxNameLength: 32,
    packageNotApplicable: true,
  },
  // UCON RFC service (SRFC) via ICF `/srfc/<name>`. Upstream AFF has no SRFC
  // format, so `srfc-v1.json` is a local extension. RFC services are TADIR
  // objects backed by UCONRFCSERVHEAD/UCONRFCSERVTEXT: package and transport
  // request apply (local packages are transport-free). UCONRFCSERVID is CHAR 30.
  {
    type: 'SRFC',
    source: 'ICF',
    affSchemaFile: 'srfc-v1.json',
    requiresFile: true,
    maxNameLength: 30,
  },
  // OAuth 2.0 client profile (OA2P) via ICF `/oa2p/<name>`. Upstream AFF has no
  // OA2P format, so `oa2p-v1.json` is a local extension. Profiles are TADIR
  // objects backed by OA2C_PROFILES/OA2P_SCOPES; OA2C_PROFILE is CHAR 30.
  {
    type: 'OA2P',
    source: 'ICF',
    affSchemaFile: 'oa2p-v1.json',
    requiresFile: true,
    maxNameLength: 30,
  },
  // UCON HTTP service (UCON_HTTP) via ICF `/ucon_http/<name>`. Upstream AFF has
  // no UCON HTTP format, so `ucon_http-v1.json` is a local extension. Services
  // are TADIR objects (OBJECT='HTTP', the code the CLI's SICF type cannot use)
  // backed by UCONHTTPSERVHEAD / UCONHTTPSERVTEXT / UCONHTTPSERVHANDL;
  // UCONHTTPSERVID is CHAR 30.
  {
    type: 'UCON_HTTP',
    source: 'ICF',
    affSchemaFile: 'ucon_http-v1.json',
    requiresFile: true,
    maxNameLength: 30,
  },
  // Transformation (XSLT program) via ICF `/xslt/<name>`. The AFF layout is a
  // pair: `<name>.xslt.json` (metadata) + `<name>.xslt.xml` (source).
  { type: 'XSLT', source: 'ICF', affSchemaFile: 'xslt-v1.json', requiresFile: true },
  // Generic AFF object types. The official AFF JSON *is* the wire document, so
  // there is no field mapping: the CLI ships the local document verbatim.
  // Transport differs per type (see `affChannel`):
  //   - APLO / CHDO / EVTB / SMBC: ADT blueSource resources whose `source/main`
  //     is the AFF document — create/pull/push/delete use the standard ADT
  //     lock/corrNr lifecycle (same module family as SAJC/SAJT).
  //   - ENHO / ENHS: read-only through the bundled ICF `/aff` endpoint; SAP's
  //     AFF reference framework has no write/delete implementation for
  //     enhancement spots/implementations, so only pull is exposed.
  // Object-name limits measured on the reference release: TADIR-OBJ_NAME is
  // CHAR 40, but the APLO handler addresses C(20) and CHDO rejects names above
  // 16, so the CLI fails those locally instead of forwarding the SAP error.
  { type: 'APLO', source: 'ADT', affSchemaFile: 'aplo-v1.json', requiresFile: true, affChannel: 'adt-blue', maxNameLength: 20 },
  { type: 'CHDO', source: 'ADT', affSchemaFile: 'chdo-v1.json', requiresFile: true, affChannel: 'adt-blue', maxNameLength: 16 },
  { type: 'EVTB', source: 'ADT', affSchemaFile: 'evtb-v1.json', requiresFile: true, affChannel: 'adt-blue', maxNameLength: 40 },
  { type: 'SMBC', source: 'ADT', affSchemaFile: 'smbc-v1.json', requiresFile: true, affChannel: 'adt-blue', maxNameLength: 40 },
  {
    type: 'ENHO',
    source: 'ICF',
    affSchemaFile: 'enho-v1.json',
    requiresFile: true,
    affChannel: 'icf',
    maxNameLength: 40,
    createUnsupportedReason:
      'enhancement implementations are read-only in abap-cli: SAP\'s AFF reference framework rejects new-object deserialization (can_handle requires an active ENHHEADER row) and ADT exposes no create resource; maintain them in Eclipse ADT/SEEF',
    pushUnsupportedReason:
      'enhancement implementations are read-only in abap-cli: the AFF reference framework has no update implementation behind the ICF endpoint; edit them in Eclipse ADT/SEEF',
    deleteUnsupportedReason:
      'enhancement implementations cannot be deleted through abap-cli: the AFF reference framework\'s delete implementation is a no-op; delete them in Eclipse ADT/SEEF',
  },
  {
    type: 'ENHS',
    source: 'ICF',
    affSchemaFile: 'enhs-v1.json',
    requiresFile: true,
    affChannel: 'icf',
    maxNameLength: 40,
    createUnsupportedReason:
      'enhancement spots are read-only in abap-cli: SAP\'s AFF reference framework rejects new-object deserialization (can_handle requires an active ENHSPOTHEADER row) and ADT exposes no create resource; maintain them in Eclipse ADT/SEEF',
    pushUnsupportedReason:
      'enhancement spots are read-only in abap-cli: the AFF reference framework has no update implementation behind the ICF endpoint; edit them in Eclipse ADT/SEEF',
    deleteUnsupportedReason:
      'enhancement spots cannot be deleted through abap-cli: the AFF reference framework\'s delete implementation is an assertion (unimplemented); delete them in Eclipse ADT/SEEF',
  },
  // dual-channel DDIC + CDS.
  // TTYP — handcrafted schema (upstream type-v1.json is type-pool, not table-type).
  {
    type: 'TTYP',
    source: 'ADT',
    affSchemaFile: 'ttyp-v1.json',
    requiresFile: true,
    channel: { icfFallback: true, eccSupported: true, fallbackReason: 'ECC_EHP6_NO_ADT_TABLETYPE' },
  },
  // MSAG — upstream schema available at msag/msag-v1.json.
  {
    type: 'MSAG',
    source: 'ADT',
    affSchemaFile: 'msag-v1.json',
    requiresFile: true,
    channel: { icfFallback: true, eccSupported: true, fallbackReason: 'ECC_EHP6_NO_ADT_MESSAGECLASS' },
  },
  // DDLS — ADT only. There is no ICF fallback; ECC releases pre-7.40 simply
  // cannot host CDS sources, so the channel-detect layer hard-errors with
  // DDLS_NOT_SUPPORTED_ON_ECC (exit 64) instead of silently degrading.
  {
    type: 'DDLS',
    source: 'ADT',
    affSchemaFile: 'ddls-v1.json',
    requiresFile: true,
    channel: { icfFallback: false, eccSupported: false },
  },
  // — Service binding metadata only (no source code). Pull writes a
  // single `<name>.srvb.json` via `metadataOnlyStrategy`. Create posts the
  // ADT binding resource and activates it; `--publish` runs the publish job.
  // Push/update is not supported: the AFF document is lossy against the ADT
  // binding model (implementation/published/minor/patch versions).
  {
    type: 'SRVB',
    source: 'ADT',
    createObjtype: 'SRVB/SVB',
    affSchemaFile: 'srvb-v1.json',
    requiresFile: true,
    pushUnsupportedReason:
      'service bindings are metadata-only; create with --publish and use the ADT publish/unpublish jobs — push/update is not supported',
  },
  // — Service definition source object (`.acds`). Pull writes
  // `<name>.srvd.json` + `<name>.srvd.acds`. Create requires `--file`.
  {
    type: 'SRVD',
    source: 'ADT',
    createObjtype: 'SRVD/SRV',
    affSchemaFile: 'srvd-v1.json',
    requiresFile: true,
  },
  // Behaviour definition source object (`.abdl`). `abap-adt-api`'s
  // `CreatableTypeIds` has no BDEF entry, but ADT exposes
  // `POST /sap/bc/adt/bo/behaviordefinitions`; the CLI posts the blueSource
  // header itself and then writes the `.abdl` source (see clients/bdef.ts).
  // Create requires `--file`; pull writes `<name>.bdef.json` +
  // `<name>.bdef.abdl`.
  {
    type: 'BDEF',
    source: 'ADT',
    createObjtype: 'BDEF/BDO',
    affSchemaFile: 'bdef-v1.json',
    requiresFile: true,
  },
  // — Three CDS companion types (`.acds`). DCLS carries access
  // control, DDLX metadata extensions, DDLA annotation definitions.
  // Create requires `--file`.
  {
    type: 'DCLS',
    source: 'ADT',
    createObjtype: 'DCLS/DL',
    affSchemaFile: 'dcls-v1.json',
    requiresFile: true,
  },
  {
    type: 'DDLX',
    source: 'ADT',
    createObjtype: 'DDLX/EX',
    affSchemaFile: 'ddlx-v1.json',
    requiresFile: true,
  },
  {
    type: 'DDLA',
    source: 'ADT',
    createObjtype: 'DDLA/ADF',
    affSchemaFile: 'ddla-v1.json',
    requiresFile: true,
  },
  // ATC configuration objects — pure-JSON AFF documents carried over
  // versioned ADT XML resources (chkcv1 / chkov1 / chkvv4). Create posts the
  // collection and needs an explicit activate; push is a locked PUT. No ICF
  // fallback exists for these resources.
  {
    type: 'CHKC',
    source: 'ADT',
    createObjtype: 'CHKC/TYP',
    affSchemaFile: 'chkc-v1.json',
    requiresFile: true,
  },
  {
    type: 'CHKO',
    source: 'ADT',
    createObjtype: 'CHKO/TYP',
    affSchemaFile: 'chko-v1.json',
    requiresFile: true,
  },
  {
    type: 'CHKV',
    source: 'ADT',
    createObjtype: 'CHKV/TYP',
    affSchemaFile: 'chkv-v1.json',
    requiresFile: true,
  },
  // CDS technical objects. DTDC / DTEB / DSFD are AFF metadata + `.acds`
  // source pairs; DSFI's `source/main` *is* the AFF JSON document. All four are
  // ADT-only (no ICF fallback).
  {
    type: 'DTDC',
    source: 'ADT',
    createObjtype: 'DTDC/DF',
    affSchemaFile: 'dtdc-v1.json',
    requiresFile: true,
  },
  {
    type: 'DTEB',
    source: 'ADT',
    createObjtype: 'DTEB/DF',
    affSchemaFile: 'dteb-v1.json',
    requiresFile: true,
  },
  {
    type: 'DSFD',
    source: 'ADT',
    createObjtype: 'DSFD/SCF',
    affSchemaFile: 'dsfd-v1.json',
    requiresFile: true,
  },
  {
    type: 'DSFI',
    source: 'ADT',
    createObjtype: 'DSFI/SFI',
    affSchemaFile: 'dsfi-v1.json',
    requiresFile: true,
  },
  // CDS type (simple type) — metadata + `.acds` source; gated by SAP's
  // CDS_SIMPLE_TYPES user parameter.
  {
    type: 'DRTY',
    source: 'ADT',
    createObjtype: 'DRTY/STY',
    affSchemaFile: 'drty-v1.json',
    requiresFile: true,
  },
  // Type pool (classic ABAP TYPE-POOL / TYPES) — AFF metadata + `.type.abap`
  // source; ADT `/ddic/typegroups`, object type `TYPE/DG`, max 5 characters.
  {
    type: 'TYPE',
    source: 'ADT',
    createObjtype: 'TYPE/DG',
    affSchemaFile: 'type-v1.json',
    requiresFile: true,
  },
  // Application jobs (SM36 / Application Jobs family) — single AFF JSON
  // document carried over the ADT blueSource resources
  // `/sap/bc/adt/applicationjob/{catalogs,templates}`; `source/main` is the
  // object's JSON document. Names are limited to 40 characters. The local AFF
  // v1 document is translated to the release-specific JSON model at write time
  // (see `formats/appjob/wire.ts`).
  {
    type: 'SAJC',
    source: 'ADT',
    createObjtype: 'SAJC',
    affSchemaFile: 'sajc-v1.json',
    requiresFile: true,
    maxNameLength: 40,
  },
  {
    type: 'SAJT',
    source: 'ADT',
    createObjtype: 'SAJT',
    affSchemaFile: 'sajt-v1.json',
    requiresFile: true,
    maxNameLength: 40,
  },
] as const;

/** sub-registry types for channel-detect / ICF fallback gating. */
const INDEX: Record<string, ObjectTypeEntry> = Object.fromEntries(
  TYPE_REGISTRY.map((e) => [e.type, e]),
);

/** Resolve the ADT objtype for create (source objects only). */
export function createObjtypeFor(type: string): string | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.createObjtype;
}

/**
 * Whether `abap create <type>` requires an abap-file-format `--file <path>`
 * input (no skeleton path exists). Case-insensitive; `false` for unknown types.
 */
export function customNameValidationFor(type: string): boolean {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.customNameValidation === true;
}

export function requiresFileFor(type: string): boolean {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.requiresFile === true;
}

/** All type codes whose `create` requires `--file` (registry order). */
export function typesRequiringFile(): string[] {
  return TYPE_REGISTRY.filter((e) => e.requiresFile === true).map((e) => e.type);
}

/** Resolve the routing strategy (ADT or ICF). */
export function sourceFor(type: string): ObjectSource | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.source;
}

/** Whether the given type is one of the 10 supported types. */
export function isSupportedType(type: string): boolean {
  const primary = type.split('/')[0]!.toUpperCase();
  return primary in INDEX;
}

/**
 * Why `abap push` cannot write this type (read-only types only), or
 * `undefined` when push is supported or the type is unknown.
 */
export function pushUnsupportedReasonFor(type: string): string | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.pushUnsupportedReason;
}

/** Object-name length limit for a type (generic SAP limit when unset). */
export function maxNameLengthFor(type: string): number | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.maxNameLength;
}

/**
 * Whether the type lives outside the package/transport model (currently SM59:
 * client-independent RFCDES entries). `create` skips the `--package`
 * requirement for these types; their flows reject explicit package/transport
 * flags instead of ignoring them.
 */
export function packageNotApplicableFor(type: string): boolean {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.packageNotApplicable === true;
}

/** Return all supported type codes (uppercase, in registry order). */
export function allSupportedTypes(): string[] {
  return TYPE_REGISTRY.map((e) => e.type);
}

/** Type codes whose `create` path is actually available (excludes read-only types). */
export function creatableTypes(): string[] {
  return TYPE_REGISTRY.filter((e) => !e.createUnsupportedReason).map((e) => e.type);
}

/** DDIC types (TABL/STRU/DOMA/DTEL) subset — single source of truth.
 *  ENQU is NOT in this set: its wire format is a JSON document, not the
 *  DOMA / DTEL / TABL-shape payload produced by `localToWire<DdicSupportedType>`.
 *  ENQU has its own format module (`formats/enqu/json.ts`) and a dedicated
 *  routing-table row (`flows/edit/routing.ts`, always ICF). */
export const DDIC_TYPES = ['DOMA', 'DTEL', 'TABL', 'STRU'] as const;
export type DdicSupportedType = (typeof DDIC_TYPES)[number];

/** HTTP service (SICF node) subset. */
export const HTTP_TYPES = ['HTTP'] as const;
export type HttpSupportedType = (typeof HTTP_TYPES)[number];

/** Transaction code (SE93) subset. */
export const TRAN_TYPES = ['TRAN'] as const;
export type TranSupportedType = (typeof TRAN_TYPES)[number];

/** Narrow an arbitrary type string to the supported DDIC types. */
export function isDdicSupportedType(t: string): t is DdicSupportedType {
  return (DDIC_TYPES as readonly string[]).includes(t);
}

/** narrow an arbitrary type string to the supported HTTP types. */
export function isHttpSupportedType(t: string): t is HttpSupportedType {
  return (HTTP_TYPES as readonly string[]).includes(t);
}

/** Narrow an arbitrary type string to the supported Transaction types. */
export function isTranSupportedType(t: string): t is TranSupportedType {
  return (TRAN_TYPES as readonly string[]).includes(t);
}

/** Canonical codes of the generic AFF object channel. */
export type AffBundleType = 'APLO' | 'CHDO' | 'EVTB' | 'SMBC' | 'ENHO' | 'ENHS';

/** AFF object types in registry order (single source: the `affChannel` field). */
export const AFF_BUNDLE_TYPES: readonly AffBundleType[] = TYPE_REGISTRY
  .filter((e) => e.affChannel !== undefined)
  .map((e) => e.type as AffBundleType);

/**
 * Resolve a type code to the generic AFF object channel, or `undefined` when
 * the type is served by another flow. Case-insensitive.
 */
export function affBundleTypeFor(type: string | undefined): AffBundleType | undefined {
  if (!type) return undefined;
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.affChannel !== undefined ? (primary as AffBundleType) : undefined;
}

/** Transport channel of an AFF object type (undefined for non-AFF types). */
export function affChannelFor(type: string | undefined): AffChannel | undefined {
  if (!type) return undefined;
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.affChannel;
}

/** Whether the type is a generic AFF object type. */
export function isAffBundleType(type: string | undefined): boolean {
  return affBundleTypeFor(type) !== undefined;
}

/**
 * Why `abap create` cannot run for this type (read-only AFF types only), or
 * `undefined` when create is supported / the type is unknown.
 */
export function createUnsupportedReasonFor(type: string): string | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.createUnsupportedReason;
}

/**
 * Why `abap delete` cannot run for this type (read-only AFF types only), or
 * `undefined` when delete is supported / the type is unknown.
 */
export function deleteUnsupportedReasonFor(type: string): string | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.deleteUnsupportedReason;
}

/** AFF schema filename registered for a type (undefined for unknown types). */
export function affSchemaFileFor(type: string): string | undefined {
  const primary = type.split('/')[0]!.toUpperCase();
  return INDEX[primary]?.affSchemaFile;
}
