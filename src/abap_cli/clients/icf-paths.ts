/**
 * ICF service URL prefix. Historically `/sap/zabap_vibe`; renamed to
 * `/sap/abap_cli` to align the deployed SICF node name with the package
 * name (`abap-cli`) and CLI binary (`abap`).
 *
 * Existing deployments on `/sap/zabap_vibe` keep working because:
 *   - The ABAP handler reads `gc_service` from its own constants and
 *     dispatches regardless of the URL prefix.
 *   - Users upgrading must `abap deploy --yes` once to recreate the SICF
 *     node at the new path; old nodes stay visible until manually removed.
 *
 * Kept in its own dependency-free module so callers such as `clients/probe.ts`
 * do not pull the ICF client (axios) into local command startup.
 */
export const ICF_BASE_PATH = '/sap/abap_cli';
