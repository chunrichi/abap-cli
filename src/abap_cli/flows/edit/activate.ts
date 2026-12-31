/**
 * `abap activate` flow.
 *
 * Activates every inactive item that belongs to one object. A root-URI-only
 * activate can report success while method / OSI items stay inactive (
 * dogfooding lesson), so the flow collects the object's inactive items from
 * the ADT inactive-objects list and activates them together.
 */
import { AdtClientWrapper } from '../../clients/adt-client.js';
import { verifyActivatedSources } from '../../clients/activation.js';
import { CliError } from '../../output/json.js';
import { resolveObject, getObjectParts } from '../../core/resolve.js';

export interface ActivateRunOptions {
  type?: string;
  yes?: boolean;
}

/** Flow outcome: JSON envelope data + human summary, printed by the command layer. */
export interface ActivateResult {
  data: Record<string, unknown>;
  human: string;
}

export async function runActivate(object: string, opts: ActivateRunOptions): Promise<ActivateResult> {
  if (!opts.yes && !process.stdin.isTTY) {
    throw new CliError('VALIDATION_ERROR', 'abap activate modifies SAP; confirm with --yes in non-interactive mode', {
      nextSteps: ['Re-run with --yes to apply activation.', 'Or use abap inspect <object> --activation to review the state first.'],
      example: 'abap activate ZCL_MY_CLASS --yes',
    });
  }
  const client = await AdtClientWrapper.create();
  const resolved = await resolveObject(client, object, opts.type);

  // Collect all inactive items that belong to this object. Method/OSI
  // items carry a #fragment URI; match on the object part only so a
  // same-prefix name (ZCL_FOO vs ZCL_FOO_BAR) never leaks in.
  const inact = await client.inactiveObjects();
  const mine = (inact ?? []).filter((i) => {
    const uri = (i?.object?.['adtcore:uri'] ?? '') as string;
    return uri.split('#')[0] === resolved.objectUrl;
  });

  if (mine.length === 0) {
    return {
      data: { object: resolved.name, activated: 0, message: 'no inactive items to activate' },
      human: `${resolved.name}: no inactive items to activate.`,
    };
  }

  const items = mine.map((i) => {
    const o = i.object as { 'adtcore:uri': string; 'adtcore:type': string; 'adtcore:name': string };
    return { uri: o['adtcore:uri'], type: o['adtcore:type'], name: o['adtcore:name'], parentUri: o['adtcore:uri'].split('#')[0] ?? o['adtcore:uri'] };
  });
  const res = await client.activateAll(items);
  // Verify the active version actually matches the latest source — SAP can
  // answer activation without replacing the active version.
  let sourceUrls: string[] = [];
  try {
    const parts = await getObjectParts(client, resolved);
    sourceUrls = parts.map((part) => part.sourceUrl);
  } catch {
    // If the parts cannot be listed (e.g. a type whose structure omits
    // sourceUri), skip the verification instead of failing the activation.
  }
  if (
    sourceUrls.length > 0 &&
    typeof client.getObjectSource === 'function' &&
    typeof client.getActiveObjectSource === 'function'
  ) {
    await verifyActivatedSources(client, sourceUrls, resolved.name);
  }
  return {
    data: { object: resolved.name, activated: items.length, messages: res.messages },
    human: `Activated ${items.length} inactive item(s) of ${resolved.name}.`,
  };
}
