/**
 * Vitest global setup: never let unit tests touch the host OS keychain.
 * macOS would show an interactive authorization dialog, which blocks the
 * test process and hides real failures. Individual tests that exercise a
 * backend explicitly (e.g. secrets-native.test.ts) override this env var.
 */
process.env.ABAP_CLI_KEYCHAIN_BACKEND ||= 'fixture';
process.env.ABAP_CLI_KEYCHAIN_FIXTURE_PASSWORD ||= 'dummy';

// Connection environment variables are runtime overrides; keep them out of
// the suite so a developer's shell exports cannot change unrelated tests.
for (const name of [
  'SAP_URL',
  'SAP_USER',
  'SAP_PASSWORD',
  'SAP_CLIENT',
  'SAP_LANGUAGE',
  'SAP_INSECURE',
  'SAP_CA',
  'SAP_TRANSPORT',
  'SAP_PACKAGE',
  'SAP_TIER',
  // Session store / reuse overrides are host-specific; tests that need them
  // set them explicitly and clean up after themselves.
  'ABAP_CLI_SESSION_DIR',
  'ABAP_CLI_SESSION_POLICY',
  'ABAP_CLI_SESSION_KEY_MODE',
]) {
  delete process.env[name];
}
