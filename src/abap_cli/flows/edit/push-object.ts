import { AdtClientWrapper } from '../../clients/adt-client.js';
import { verifyActivatedSources } from '../../clients/activation.js';
import { CliError } from '../../output/json.js';
import type { Warning } from '../../output/meta.js';
import { lockWithFugrFallback, transportFromLock } from '../../core/transport.js';

export type PushStage =
  | 'lock'
  | 'write'
  | 'check'
  | 'activate'
  | 'unlock'
  // textpool stages (mixed-mode route).
  | 'read'
  | 'textpool-adt'
  | 'textpool-icf'
  // DDIC stages (ICF route).
  | 'ddic-icf'
  // DOMA/DTEL long-text companion (ICF `/ddic/<type>/<name>/docu`).
  | 'docu-icf'
  // TTYP/MSAG/DDLS stages (channel-detect route).
  | 'channel-adt'
  | 'channel-icf';

export interface PushPart {
  subtype: string;
  sourceUrl: string;
  content: string;
}

export interface PushObject {
  name: string;
  type: string;
  objectUrl: string;
}

export interface PushOptions {
  transport: string;
  /** Stop after the syntax check; do not activate. */
  checkOnly: boolean;
  /** Write source but skip activation (used by `abap create --no-activate`). Defaults to true. */
  activate?: boolean;
  /** Plan only — record stages without making mutating ADT calls. */
  dryRun?: boolean;
  /** Per-stage callback for --json result reporting. */
  onStage?: (stage: PushStage) => void;
  /** Non-fatal warning (e.g. unlock failed after a successful push) — U. */
  onWarning?: (warning: Warning) => void;
}

/**
 * Execute lock → set source → (syntax check) → unlock → activate for one object.
 *
 * The lock must be released before activation: SAP's activation service rejects
 * a locked object with HTTP 403 "currently editing". The lock is therefore
 * released explicitly on the activation path and by the finally block on every
 * early-return or failure path; a failed unlock surfaces as UNLOCK_WARNING on
 * the success path.
 */
export async function pushObject(
  client: AdtClientWrapper,
  object: PushObject,
  parts: PushPart[],
  opts: PushOptions,
): Promise<string> {
  // Dry-run: record every stage, perform no mutating calls.
  if (opts.dryRun) {
    opts.onStage?.('lock');
    for (const part of parts) opts.onStage?.('write');
    opts.onStage?.('check');
    if (!opts.checkOnly && opts.activate !== false) opts.onStage?.('activate');
    opts.onStage?.('unlock');
    return opts.transport;
  }

  let lockHandle: string | undefined;
  let lockUrl = object.objectUrl;
  let effectiveTransport = opts.transport;
  let locked = false;
  try {
    opts.onStage?.('lock');
    const lockedResult = await lockWithFugrFallback(client, object.objectUrl);
    lockHandle = lockedResult.lock.LOCK_HANDLE;
    lockUrl = lockedResult.lockUrl;
    effectiveTransport = transportFromLock(lockedResult.lock, opts.transport);
    locked = true;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError('LOCK_FAILED', `Cannot lock ${object.name}: ${message}`, {
      details: { object: object.name },
      nextSteps: [
        `Check who holds the lock: abap inspect ${object.name} --locks`,
        'Wait for the lock to be released, or release it manually in SE03.',
      ],
      example: `abap inspect ${object.name} --locks`,
      references: 'skills/abap-cli-edit/references/errors.md#lock_failed',
    });
  }

  try {
    // Write each part's source (locked) with the transport actually reported
    // by the lock header, not a preselected task/request.
    for (const part of parts) {
      opts.onStage?.('write');
      try {
        await client.setObjectSource(part.sourceUrl, part.content, lockHandle, effectiveTransport);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new CliError('SAP_ERROR', `Failed to write source of ${object.name} (${part.subtype}): ${message}`, {
          object: object.name,
          subtype: part.subtype,
          stage: 'write',
        });
      }
    }

    const mainPart = parts.find((p) => p.subtype === 'main');

    // In check-only mode: verify via content-based syntax check, then stop.
    // In full mode: skip it — a content check establishes an edit session on the
    // object in real SAP, which makes the subsequent activate fail with
    // "currently editing". Activation itself performs a complete syntax check.
    if (opts.checkOnly) {
      opts.onStage?.('check');
      const checkErrors: { line: number; offset: number; severity: string; text: string; uri: string }[] = [];
      for (const part of parts) {
        if (part.content.trim() === '') continue;
        const mainUrl = mainPart?.sourceUrl ?? part.sourceUrl;
        const results = await client.syntaxCheckContent(part.sourceUrl, mainUrl, part.content);
        for (const r of results) {
          if (r.severity === 'E') checkErrors.push({ line: r.line, offset: r.offset, severity: r.severity, text: r.text, uri: r.uri });
        }
      }
      if (checkErrors.length > 0) {
        throw new CliError('SYNTAX_ERROR', `Syntax check failed for ${object.name}`, {
          object: object.name,
          stage: 'check',
          errors: checkErrors,
        });
      }
      return effectiveTransport;
    }

    // Write-only mode (create --no-activate): persist source, skip activation.
    if (opts.activate === false) {
      return effectiveTransport;
    }

    // Release the edit lock BEFORE activating. SAP's activation service refuses
    // to activate an object that is currently locked and answers HTTP 403
    // "User X is currently editing Y" — even when we hold the lock ourselves.
    // Holding the lock through activation was the real reason the previous
    // implementation sent a request shape that silently no-ops, which left
    // every push written-but-inactive while still reporting success.
    opts.onStage?.('unlock');
    try {
      await client.unLock(lockUrl, lockHandle);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('SAP_ERROR', `Cannot activate ${object.name}: the edit lock could not be released`, {
        object: object.name,
        stage: 'unlock',
        detail: message,
        nextSteps: [
          `Release the lock manually in SE03, then re-run the push.`,
          `Check who holds the lock: abap inspect ${object.name} --locks`,
        ],
      });
    }
    locked = false;
    lockHandle = undefined;

    // Activate — performs a complete syntax check server-side. `requireExecuted`
    // makes an HTTP-200 silent no-op (activationExecuted=false) a failure: on
    // the push path "nothing to activate" cannot be a legitimate answer.
    opts.onStage?.('activate');
    try {
      await client.activate(object.objectUrl, object.type, object.name, { requireExecuted: true });
    } catch (error: unknown) {
      // `clients/activation.ts` already raises a precise ACTIVATION_FAILED
      // carrying SAP's messages, the `lineScope` note and actionable
      // nextSteps. Re-wrapping it here duplicated the "Activation failed for X"
      // prefix and dropped those details (feedback F-05 / F-08).
      if (error instanceof CliError && error.code === 'ACTIVATION_FAILED') {
        throw new CliError('ACTIVATION_FAILED', error.message, {
          details: {
            ...(error.details ?? {}),
            object: object.name,
            stage: 'activate',
            written: true,
            activated: false,
          },
          nextSteps: error.nextSteps ?? [
            `${object.name} was written to SAP but NOT activated — the active version is unchanged.`,
            `Inspect the pending state: abap inspect ${object.name} --activation`,
            `Get line numbers relative to your local file: abap check syntax <file>`,
          ],
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError('ACTIVATION_FAILED', `Activation failed for ${object.name}: ${message}`, {
        object: object.name,
        stage: 'activate',
        detail: message,
        written: true,
        activated: false,
        nextSteps: [
          `${object.name} was written to SAP but NOT activated — the active version is unchanged.`,
          `Inspect the pending state: abap inspect ${object.name} --activation`,
        ],
      });
    }

    // Post-activation verification: SAP can report success while the active
    // version still serves the previous source. Compare latest vs active for
    // every written part and fail when they diverge.
    if (typeof client.getObjectSource === 'function' && typeof client.getActiveObjectSource === 'function') {
      await verifyActivatedSources(
        client,
        parts.map((part) => part.sourceUrl),
        object.name,
      );
    }
    return effectiveTransport;
  } finally {
    // Lock is always released on every completion path (check-only, write-only,
    // activate); a failed unlock is a non-fatal UNLOCK_WARNING, never an error.
    if (locked && lockHandle) {
      opts.onStage?.('unlock');
      try {
        await client.unLock(lockUrl, lockHandle);
      } catch {
        opts.onWarning?.({
          code: 'UNLOCK_WARNING',
          message: `Object ${object.name} was updated but the edit lock could not be released; release it manually in SE03`,
          details: { object: object.name, unlock: 'failed' },
        });
      }
    }
  }
}
