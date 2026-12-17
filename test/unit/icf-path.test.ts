/**
 * Tests for the ICF path centralization.
 *
 * The `/sap/zabap_vibe` URL prefix has been renamed to `/sap/abap_cli`. The
 * change is centralized in `clients/icf-paths.ts#ICF_BASE_PATH` so every
 * client-side surface (IcfClient, probe, deploy, runtime-probe) shares the
 * same constant. These tests guard against accidental regressions.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { ICF_BASE_PATH } from '../../src/abap_cli/clients/icf-paths.js';
import { ICF_SERVICE_VERSION } from '../../src/abap_cli/clients/icf-version.js';

const pkg = createRequire(import.meta.url)('../../package.json') as { version: string };

describe('ICF_BASE_PATH centralization', () => {
  it('is /sap/abap_cli', () => {
    expect(ICF_BASE_PATH).toBe('/sap/abap_cli');
  });

  it('version constant follows the package release line', () => {
    expect(ICF_SERVICE_VERSION).toBe(pkg.version);
  });
});
