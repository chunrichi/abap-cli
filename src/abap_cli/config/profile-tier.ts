/**
 * Profile tiers and the read-only safety gate.
 *
 * `tier` records the role of the SAP system bound to a profile:
 *   - `dev` (default): full access.
 *   - `qa`: read + execute/test commands allowed; SAP-writing commands blocked.
 *   - `prod`: read-only commands only (no writes, no code execution).
 *
 * The tier is a local safety rail, not an access-control boundary: a user who
 * can edit the profile or set `SAP_TIER` can change it. It prevents agents
 * from accidentally writing to a production system when the profile is tagged
 * `prod`, while still allowing read-only inspection and `--dry-run` plans.
 */
import { CliError } from '../output/json.js';

export const PROFILE_TIERS = ['dev', 'qa', 'prod'] as const;
export type ProfileTier = (typeof PROFILE_TIERS)[number];
export const DEFAULT_PROFILE_TIER: ProfileTier = 'dev';

/** Parse a tier string (case-insensitive); undefined when not a valid tier. */
export function parseProfileTier(raw: unknown): ProfileTier | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().toLowerCase();
  return (PROFILE_TIERS as readonly string[]).includes(value) ? (value as ProfileTier) : undefined;
}

/** Validate a CLI option / bundle value: invalid values are INVALID_ARGUMENT. */
export function validateProfileTier(raw: string): ProfileTier {
  const tier = parseProfileTier(raw);
  if (!tier) {
    throw new CliError('INVALID_ARGUMENT', `Invalid tier '${raw}' — expected one of: ${PROFILE_TIERS.join(', ')}`, {
      details: { allowedValues: [...PROFILE_TIERS] },
      nextSteps: ['Use dev for full access, qa for read/execute without writes, or prod for read-only.'],
      example: 'abap profile add dev --url https://sap.example.com --username DEV --tier dev',
    });
  }
  return tier;
}

/** Resolve a stored/imported tier value; absent means dev, invalid is CONFIG_ERROR. */
export function resolveStoredProfileTier(raw: unknown, profileName?: string): ProfileTier {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_PROFILE_TIER;
  const tier = parseProfileTier(raw);
  if (!tier) {
    const where = profileName ? ` in profile '${profileName}'` : '';
    throw new CliError('CONFIG_ERROR', `Invalid tier '${String(raw)}'${where}; expected one of: ${PROFILE_TIERS.join(', ')}`, {
      details: { tier: raw, ...(profileName ? { profile: profileName } : {}) },
      nextSteps: [profileName ? `Fix it: abap profile set ${profileName} --tier dev` : 'Use dev, qa or prod.'],
    });
  }
  return tier;
}
