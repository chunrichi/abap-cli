import type { AdtClientWrapper } from '../clients/adt-client.js';
import { CliError } from '../output/json.js';
import { getObjectPartsWithMeta, type ObjectPart } from '../formats/object-parts.js';
import { resolveFugrMemberSource } from '../formats/fugr-layout.js';
import { toCanonicalFuncSource } from '../formats/func-pseudo.js';
import { SEARCH_RESULT_LIMIT } from './limits.js';
import { asSearchString } from './search-result.js';

export interface ResolvedObject {
  name: string;
  type: string;
  objectUrl: string;
  /** Package from the search hit — used to detect local-package (transport-free) objects. */
  packageName?: string;
  parts: ObjectPart[];
}

/**
 * Locate an object by name (optionally filtered by type) and normalize its name.
 * Throws OBJECT_NOT_FOUND / AMBIGUOUS_OBJECT.
 *
 * Real-ADT quirk: the quickSearch endpoint requires `*` wildcards — a bare
 * exact name returns zero hits (verified against vhcala4hci 2026-08-04). We
 * retry with `*NAME*` when the exact-name search finds nothing, then filter
 * for the exact match (mock's substring matching stays compatible).
 */
export async function resolveObject(
  client: AdtClientWrapper,
  name: string,
  type?: string,
): Promise<ResolvedObject> {
  const normalized = name.trim().toUpperCase();
  let results = await client.searchObject(normalized, type, SEARCH_RESULT_LIMIT);
  if (results.length === 0) {
    // Real ADT needs wildcards; fall back to *NAME* so exact objects resolve.
    results = await client.searchObject(`*${normalized}*`, type, SEARCH_RESULT_LIMIT);
  }
  const matchesByName = (hits: typeof results) =>
    hits.filter((r) => asSearchString(r['adtcore:name']).toUpperCase() === normalized);
  let matches = matchesByName(results);
  if (matches.length === 0 && type) {
    // Some ADT quickSearch builds silently return nothing when the type
    // filter is a child type such as FUGR/FF. Retry without the filter and
    // apply the type constraint locally so function modules stay resolvable.
    results = await client.searchObject(normalized, undefined, SEARCH_RESULT_LIMIT);
    matches = matchesByName(results);
    if (matches.length === 0) {
      results = await client.searchObject(`*${normalized}*`, undefined, SEARCH_RESULT_LIMIT);
      matches = matchesByName(results);
    }
    const wantedType = type.trim().toUpperCase();
    matches = matches.filter((r) => asSearchString(r['adtcore:type']).toUpperCase().startsWith(wantedType));
  }
  if (matches.length === 0) {
    throw new CliError('OBJECT_NOT_FOUND', `Object ${normalized} not found in system`, {
      details: { object: normalized },
      nextSteps: ["Verify the name: 'abap search <query>'.", "Confirm the active system: 'abap profile test <name>'."],
      example: `abap search ${normalized}`,
    });
  }
  if (matches.length > 1 && !type) {
    throw new CliError('AMBIGUOUS_OBJECT', `Object ${normalized} matches multiple types; specify --type`, {
      object: normalized,
      types: matches.map((m) => asSearchString(m['adtcore:type'])),
    });
  }
  // matches.length > 0 guaranteed by the checks above
  const hit = matches[0]!;
  const hitName = asSearchString(hit['adtcore:name']);
  const hitType = asSearchString(hit['adtcore:type']);
  const hitUrl = asSearchString(hit['adtcore:uri']);
  const hitPackage = asSearchString(hit['adtcore:packageName']);
  return {
    name: hitName || normalized,
    type: hitType,
    objectUrl: hitUrl,
    ...(hitPackage ? { packageName: hitPackage } : {}),
    parts: [],
  };
}

/** Fetch all source parts (class includes or the single main part) of an object. */
export async function getObjectParts(
  client: AdtClientWrapper,
  object: { name: string; objectUrl: string },
  retries = 0,
  delayMs = 400,
): Promise<ObjectPart[]> {
  const result = await getObjectPartsWithMeta(client, object, retries, delayMs);
  return result.parts;
}

export interface ResolvedSourceTarget {
  /** ADT source URI of the part the local file corresponds to. */
  sourceUrl: string;
  /** Main program / root source URI (used as the syntax-check main context). */
  mainSourceUrl: string;
  /** ADT object URL (lock/syntax-check object identity for FUGR members). */
  objectUrl: string;
  /** FUGR function-module files are stored locally in canonical AFF form. */
  canonicalFunc?: boolean;
  /** All parts of the object (empty for FUGR member lookups). */
  parts: ObjectPart[];
}

/**
 * Normalize a remote source string into the shape stored locally for that
 * part. FUGR function-module files are persisted in canonical AFF pseudo form
 * (`FUNCTION x` + explicit IMPORTING/... sections), while ADT returns the
 * SAP-native `*"~` comment interface — comparing raw strings would always
 * report divergence for an untouched pulled file.
 */
export function normalizeRemoteSourceForCompare(
  target: Pick<ResolvedSourceTarget, 'canonicalFunc'>,
  raw: string,
  objectName: string,
): string {
  return target.canonicalFunc ? toCanonicalFuncSource(raw, objectName) : raw;
}

/**
 * Resolve the ADT source target for one local file subtype.
 *
 * Function-group members (function modules and includes) are independent ADT
 * objects whose structure only exposes the group main part through
 * `getObjectParts`; comparing them against `main` would diff/check the wrong
 * source. Resolve those through the FUGR layout first and only fall back to
 * the object-parts list for regular source objects.
 */
export async function resolveSourceTarget(
  client: AdtClientWrapper,
  object: { name: string; type?: string; objectUrl: string },
  subtype: string,
): Promise<ResolvedSourceTarget | undefined> {
  const fugrMember = await resolveFugrMemberSource(
    client,
    {
      name: object.name,
      type: object.type ?? '',
      objectUrl: object.objectUrl,
    },
    subtype,
  );
  if (fugrMember) {
    return {
      sourceUrl: fugrMember.sourceUrl,
      mainSourceUrl: fugrMember.saplUrl,
      objectUrl: fugrMember.objectUrl,
      canonicalFunc: subtype.endsWith('.func'),
      parts: [],
    };
  }
  const parts = await getObjectParts(client, object);
  const part = parts.find((p) => p.subtype === subtype) ?? parts.find((p) => p.subtype === 'main');
  if (!part) return undefined;
  const main = parts.find((p) => p.subtype === 'main') ?? part;
  return { sourceUrl: part.sourceUrl, mainSourceUrl: main.sourceUrl, objectUrl: object.objectUrl, parts };
}

/** DDIC types the CLI can create/pull via the ICF service.
 * TTYP/MSAG reach ICF only via the channel-detect
 *  fallback (not via this set — they default to ADT). Keep this set
 *  exclusively the four "ICF-only" DDIC types. */
const DDIC_ICF_SUPPORTED = new Set(['DOMA', 'DTEL', 'TABL', 'STRU']);

/** types routed through channel-detect.
 *  These types prefer ADT but allow ICF fallback when the system profile
 *  reports an ECC release. Distinct from `DDIC_ICF_SUPPORTED` (which is
 *  ICF-only) — `ADT_ROUTED_TYPES` is "ICF optional". */
const ADT_ROUTED_TYPES = new Set(['TTYP', 'MSAG', 'DDLS']);

/** object types the CLI can create/pull/push via the self-built ICF service. */
const ICF_ROUTED_TYPES = new Set<string>([...DDIC_ICF_SUPPORTED, 'HTTP', 'TRAN']);

/** union of all types the push validator should let through.
 *  Derived from `types/registry.ts` (the single source of truth) — every
 *  registered type, regardless of source. ADT-routed types (TTYP/MSAG/DDLS)
 *  reach the SAP via channel-detect rather than the legacy /ddic/<type>
 *  ICF route, but they are still valid push targets from the perspective
 *  of `validateLocalFile`. */
import { allSupportedTypes, sourceFor } from '../types/registry.js';
const VALIDATED_ROUTE_TYPES = new Set<string>(
  allSupportedTypes().filter((t) => sourceFor(t) !== undefined),
);

/**
 * 014/: validate a local file before push. Source files are passed through
 * DDIC files for the four supported types (DOMA/DTEL/TABL/STRU), HTTP service
 * (.http.json), and Transaction code (.tran.json) are allowed through to the
 * matching ICF endpoint. TTYP/MSAG/DDLS share the .json extension but route
 * through channel-detect in `pushChannelRoutedFile`, so they are also accepted
 * here. Unknown DDIC-looking types still raise DDIC_NOT_SUPPORTED.
 */
export function validateLocalFile(resolved: { objectName: string; objectType: string; route: string }): void {
  if (resolved.route === 'icf') {
    if (!VALIDATED_ROUTE_TYPES.has(resolved.objectType)) {
      throw new CliError(
        'DDIC_NOT_SUPPORTED',
        `Object ${resolved.objectName} (${resolved.objectType}) is a DDIC object; not supported in this phase`,
        { object: resolved.objectName, type: resolved.objectType },
      );
    }
    // Supported route — allowed through (handler picks the endpoint).
  }
}
