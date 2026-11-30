import { readCapability, type TextpoolCapability } from './textpool-capability.js';

export type TextpoolRoute = 'adt' | 'icf';
export type TextpoolOperation = 'read' | 'write';

/**
 * Mixed-mode routing: reads the cached SystemProfile capability (recorded once
 * at connect/init, refreshed lazily when the record predates the discovery
 * probe) and picks the route DIRECTLY — no fallback on the fly.
 *
 * Conservative defaults when the profile has no adtTextpool record (not probed):
 *   - read  → ADT (callers refresh the cache through `ensureTextpoolCapability`
 *             before routing, so this only applies when discovery is unavailable)
 *   - write → ICF (never claim a writable endpoint we have not seen)
 */
export function routeTextpool(
  systemName: string,
  op: TextpoolOperation,
  capability?: TextpoolCapability | null,
): TextpoolRoute {
  const cap = capability === undefined ? readCapability(systemName) : capability;
  if (!cap) return op === 'read' ? 'adt' : 'icf';
  if (op === 'read') return cap.read ? 'adt' : 'icf';
  return cap.write ? 'adt' : 'icf';
}
