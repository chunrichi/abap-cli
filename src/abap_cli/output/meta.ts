/**
 * Envelope warnings.
 *
 * Public API:
 *  - collectWarning / getWarnings / resetWarnings: structured non-fatal
 *    warnings that only ever appear in `meta.warnings`, never in the error
 *    envelope.
 *  - buildMeta: snapshot of the collected warnings. It is the only metadata
 *    the envelope carries, and is omitted entirely when there are none.
 *  - getOriginalArgv: lazy snapshot of process.argv.slice(2) captured on first
 *    call, before commander mutates process.argv. Used to detect flags that the
 *    parser silently swallowed (e.g. unknown flags on a subcommand that doesn't
 *    define them).
 */

let _originalArgv: string[] | undefined;

/** Lazy snapshot of process.argv.slice(2) captured on first call, before
 *  commander mutates process.argv. */
export function getOriginalArgv(): string[] {
  if (!_originalArgv) _originalArgv = process.argv.slice(2);
  return _originalArgv;
}

export type WarningCode =
  | 'UNLOCK_WARNING'        // push succeeded but the edit lock could not be released
  // F-02: `pull` returns the working-area (latest) version by default, which is
  // NOT what `abap run` executes while the object has an unactivated version.
  | 'PENDING_INACTIVE_VERSION'
  // F-04: `create` pulls the new skeleton back locally; an existing local draft
  // was kept instead of being silently overwritten.
  | 'LOCAL_FILE_KEPT'
  // create DEVC — the package was created but the local AFF copy could not be written
  | 'LOCAL_FILE_WRITE_FAILED'
  | 'PASSWORD_EXPORT'       // connection export includes passwords
  | 'KEYCHAIN_WARNING'      // OS keychain store/cleanup failed (degraded continue)
  | 'FORCE_BYPASSED'        // deploy --force bypassed safety guards
  | 'PROFILE_MISMATCH'      // stored profile differs from current config
  | 'PAGINATION_LIMITED'    // search --page-all hit the page cap; result truncated
  | 'ICF_CHECK_DEGRADED'    // init ICF deployment check degraded (non-blocking)
  | 'ICF_OUTDATED_DEADLOCK' // deploy status reports outdated gc_version (likely user transport holds the new source)
  // textpool pull — per-category soft warning when object has no
  // elements of that category (CLAS has no selections, FUGR has no headings, etc.)
  | 'TEXTPOOL_CATEGORY_MISSING'
  // push — local package object is transport-free; an explicit --tr is ignored
  | 'PUSH_TR_IGNORED_TMP'
  // pull FUGR — search omitted members and direct ADT lookup could not read them
  | 'FUGR_MEMBER_MISSING'
  // pull DOMA/DTEL — the 0..1 long-text companion could not be pulled; the
  // main object file was still written.
  | 'DOCU_PULL_FAILED'
  // pull DOMA/DTEL — the SAP-side long text did not validate against
  // docu-v1.json; nothing was written locally.
  | 'DOCU_PULL_INVALID'
  // pull DOMA/DTEL --overwrite — the remote object has no long text and the
  // stale local companion file was removed.
  | 'DOCU_LOCAL_STALE_REMOVED'
  // stuck-reports writer
  | 'STUCK_REPORT_DEGRADED' // writeStuckReport encountered non-fatal issues
  | 'STEAMPUNK_ICF_MANUAL'  // deploy on Steampunk: ICF node must be wired via CF route
  // bundled-service deploy — manifest missing, deployed as-is without the release merge
  | 'DEPLOY_MANIFEST_MISSING'
  // profile add/set/init — the pasted URL carried a path/query/fragment; only
  // the origin is persisted because the ADT client appends resource paths.
  | 'URL_NORMALIZED'
  // activate — SAP answered HTTP 200 with activationExecuted=false; a
  // standalone activate cannot tell an already-active object from a silent
  // no-op, so it surfaces the flag instead of failing (push hard-fails).
  | 'ACTIVATION_NOT_EXECUTED'
  // session lifecycle — degraded reuse surfaces in `--json` (not just a
  // once-per-process stderr line) so an agent can see why reuse is off.
  | 'SESSION_REUSE_DISABLED'   // no durable session store / non-persistent key backend
  | 'SESSION_REUSE_UNSTABLE'   // SAP kept rejecting the stored session; reuse paused
  | 'SESSION_JAR_CORRUPT'      // stored jar could not be decrypted; discarded
  | 'SESSION_STORE_FALLBACK'   // home not writable; workspace store is in use
  ;

export interface Warning {
  code: WarningCode;
  message: string;
  details?: Record<string, unknown>;
}

/** The only envelope metadata: structured warnings. Rendered as
 *  `"meta": { "warnings": [...] }` and omitted when the list is empty. */
export interface OutputMeta {
  warnings: Warning[];
}

const warnings: Warning[] = [];

/** Record a non-fatal warning (only surfaces in meta.warnings). */
export function collectWarning(
  code: WarningCode,
  message: string,
  details?: Record<string, unknown>,
): void {
  warnings.push(details ? { code, message, details } : { code, message });
}

/** Snapshot of collected warnings (copy, so callers cannot mutate the store). */
export function getWarnings(): Warning[] {
  return warnings.slice();
}

/** Clear collected warnings (test isolation). */
export function resetWarnings(): void {
  warnings.length = 0;
}

/** Build the envelope meta block (warnings only; omitted when empty). */
export function buildMeta(): OutputMeta {
  return { warnings: getWarnings() };
}
