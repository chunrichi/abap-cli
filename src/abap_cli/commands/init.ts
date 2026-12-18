import { Command } from 'commander';
import { CliError, printError, printResult, printSchema, jsonFromCommand, type CommandSchema } from '../output/json.js';
import { runInitFromOpts, runInitWizard, runInitShowConfig, runInitUnset } from '../flows/setup/init.js';
import { scaffoldAgents, type AgentTarget } from '../flows/setup/init-agents.js';
import { recordAgentTarget } from '../flows/setup/pack.js';
import { baseSchema, schemaOption } from './schema-helpers.js';

export const SCHEMA: CommandSchema = {
  ...baseSchema('init', 'Initialize the workspace (bind a profile, write .abap.json) and/or scaffold AI agent context.', 'abap init [options]', 'local'),
  description: 'Initialize the workspace — bind a profile, write .abap.json, inspect, clear fields, or scaffold AI agent context.',
  arguments: [],
  options: [
    { name: '--profile', type: 'string', valuePlaceholder: '<name>', description: 'Use an existing global profile (created with `abap profile add`).' },
    { name: '--url', type: 'string', valuePlaceholder: '<url>', description: 'SAP system URL (TTY wizard only).' },
    { name: '--client', type: 'string', valuePlaceholder: '<client>', description: 'SAP client number.' },
    { name: '--username', type: 'string', valuePlaceholder: '<user>', description: 'SAP username.' },
    { name: '--password', type: 'string', valuePlaceholder: '<password>', description: 'SAP password (stored in the credential store).' },
    { name: '--language', type: 'string', valuePlaceholder: '<language>', description: 'SAP language.' },
    { name: '--insecure', type: 'boolean', description: 'Skip SSL certificate verification (development only).' },
    { name: '--ca', type: 'string', valuePlaceholder: '<path>', description: 'PEM CA certificate to import into ~/.abap-cli/certificates/ and bind to this profile.' },
    { name: '--tr', type: 'string', valuePlaceholder: '<transport>', description: 'Default transport number (written to .abap.json).' },
    { name: '--package', type: 'string', valuePlaceholder: '<package>', description: 'Default SAP package (written to .abap.json).' },
    { name: '--source-dir', type: 'string', valuePlaceholder: '<path>', description: 'Base directory for `push --all` / `check --all` (written to .abap.json).' },
    { name: '--show-config', type: 'boolean', description: 'Print the current workspace config (.abap.json) as JSON and exit.' },
    { name: '--unset-package', type: 'boolean', description: 'Remove the `package` key from .abap.json.' },
    { name: '--unset-tr', type: 'boolean', description: 'Remove the `transport` key from .abap.json.' },
    { name: '--unset-source-dir', type: 'boolean', description: 'Remove the `sourceDir` key from .abap.json.' },
    { name: '--test-connection', type: 'boolean', description: 'Probe TLS + auth and report results (implies --test-tls --test-auth).' },
    { name: '--test-tls', type: 'boolean', description: 'Probe the TLS handshake.' },
    { name: '--test-auth', type: 'boolean', description: 'Probe authentication (after TLS).' },
    { name: '--agent', type: 'string', valuePlaceholder: '<target>', description: 'Scaffold agent context files. One of: agents | copilot | claude | cursor | generic.', allowedValues: ['agents', 'copilot', 'claude', 'cursor', 'generic'] },
    { name: '--force', type: 'boolean', description: 'Overwrite existing files when scaffolding --agent (default: skip).' },
    { name: '--yes', type: 'boolean', description: 'Skip all prompts; fail if required input is missing.' },
    { name: '--non-interactive', type: 'boolean', description: 'Alias of --yes.' },
    schemaOption(),
  ],
  exclusiveGroups: [
    ['--unset-package', '--unset-tr', '--unset-source-dir'],
  ],
  examples: [
    { description: 'First-time bind', command: 'abap init --profile DEV --tr DEVK900001 --package Z_MY_PACKAGE --yes' },
    { description: 'Inspect current config', command: 'abap init --show-config' },
    { description: 'Scaffold vendor-neutral agent context', command: 'abap init --agent agents' },
  ],
  errors: [
    { code: 'CONFIG_ERROR', category: 'CONFIG_ERROR', exitCode: 3 },
    { code: 'FILE_EXISTS', category: 'USAGE', exitCode: 2 },
    { code: 'USAGE', category: 'USAGE', exitCode: 2 },
    { code: 'INVALID_ARGUMENT', category: 'USAGE', exitCode: 2 },
  ],
};

/** `abap init` (parent) help: option groups, examples, profile references. */
function initParamHelp(): string {
  return [
    '',
    'Option groups:',
    '  Profile binding:  --profile <name>           (use an existing global profile)',
    '  Workspace:        --tr <transport> --package <pkg> --source-dir <path>',
    '                    (written to .abap.json as defaults; existing file is updated, not replaced)',
    '  Inspect:          --show-config              (print current .abap.json as JSON)',
    '  Clear fields:     --unset-package | --unset-tr | --unset-source-dir',
    '                    (remove a single key from .abap.json; --yes to skip prompt)',
    '  Direct fields:    --url, --client, --username, --password, --language, --insecure, --ca',
    '                    (TTY mode only — non-interactive refuses)',
    '  Test/verify:      --test-connection, --test-tls, --test-auth',
    '  Agent scaffold:   --agent agents|generic|copilot|claude|cursor [--force]',
    '                    (agents / generic write the neutral .agents/ tree; copilot/claude/cursor',
    '                     add the vendor skills/agents dirs and any vendor overlay file)',
    '  Non-interactive:  --yes / --non-interactive',
    '',
    'Examples:',
    '  # First-time bind (creates .abap.json)',
    '  abap init --profile DEV --tr DEVK900001 --package Z_MY_PACKAGE --yes',
    '',
    '  # Update an existing workspace — change default transport / package only',
    '  abap init --tr DEVK900002 --package Z_NEW --yes',
    '  abap init --profile QA --yes          # rebind to a different profile',
    '',
    '  # Inspect / clear (replaces the former `abap config` command)',
    '  abap init --show-config',
    '  abap init --unset-package --yes',
    '  abap init --unset-tr --unset-source-dir --yes',
    '',
    '  # CI / non-interactive (profile must exist)',
    '  abap profile add CI --url https://... --username CI_USER --password ...',
    '  abap init --profile CI --yes',
    '',
    '  # Scaffold agent context (idempotent)',
    '  abap init --agent agents              # vendor-neutral .agents/ tree',
    '  abap init --agent copilot             # vendor-specific tree (.github/)',
    '  abap init --agent agents --force      # overwrite existing files',
    '',
    'Connection profiles:',
    '  --url / --username / --password are accepted only in interactive (TTY) mode.',
    '  In scripts and CI, create a profile once:',
    '    abap profile add <name> --url <url> --username <user> --password <pass>',
    '  Then reference it here:',
    '    abap init --profile <name>',
    '',
    'To switch workspaces to an existing profile later, re-run `abap init --profile <name>`.',
    '',
  ].join('\n');
}

const AGENT_VALUES: AgentTarget[] = ['agents', 'copilot', 'claude', 'cursor', 'generic'];

export function registerInitCommand(program: Command): void {
  const init = program
    .command('init')
    .description('Initialize the workspace (bind a profile, write .abap.json) and/or scaffold AI agent context')
    .addHelpText('after', initParamHelp())
    .option('--profile <name>', 'Use an existing global profile (created with `abap profile add`)')
    .option('--url <url>', 'SAP system URL (TTY mode only)')
    .option('-c, --client <client>', 'SAP client number')
    .option('-u, --username <user>', 'SAP username')
    .option('-p, --password <password>', 'SAP password')
    .option('-l, --language <language>', 'SAP language')
    .option('--insecure', 'Skip SSL certificate verification (development only)')
    .option('--ca <path>', 'PEM CA certificate to import into ~/.abap-cli/certificates/ and bind to this profile')
    .option('--tr <transport>', 'Default transport number (written to .abap.json)')
    .option('--package <package>', 'Default SAP package (written to .abap.json)')
    .option('--source-dir <path>', 'Base directory for `push --all` / `check --all` (written to .abap.json)')
    .option('--show-config', 'Print the current workspace config (.abap.json) as JSON and exit (read-only; replaces `abap config show`)')
    .option('--unset-package', 'Remove the `package` key from .abap.json')
    .option('--unset-tr', 'Remove the `transport` key from .abap.json')
    .option('--unset-source-dir', 'Remove the `sourceDir` key from .abap.json')
    .option('--test-connection', 'Probe TLS + auth and report results (implies --test-tls --test-auth)')
    .option('--test-tls', 'Probe the TLS handshake')
    .option('--test-auth', 'Probe authentication (after TLS)')
    .option('--agent <target>', `Scaffold agent context files. One of: ${AGENT_VALUES.join(' | ')}`)
    .option('--force', 'Overwrite existing files when scaffolding --agent (default: skip)')
    .option('--yes', 'Skip all prompts; fail if required input is missing (alias: --non-interactive)')
    .option('--non-interactive', 'Alias of --yes')
    .option('--schema', 'Print the command parameter schema as JSON and exit (no SAP call)')
    .action(async (opts, cmd) => {
      const mode = jsonFromCommand(cmd);

      // --schema branch — emit machine-readable parameter schema (no SAP call).
      if (cmd.optsWithGlobals().schema) {
        printSchema(SCHEMA, mode);
        return;
      }

      // --agent can run independently of any profile/workspace fields.
      if (typeof opts.agent === 'string') {
        const target = opts.agent as AgentTarget;
        if (!AGENT_VALUES.includes(target)) {
          printError(mode, new CliError('USAGE',
            `Unknown --agent value '${target}'. Allowed: ${AGENT_VALUES.join(', ')}`,
            { nextSteps: ['Run `abap init --agent agents` (or copilot/claude/cursor/generic).'], example: 'abap init --agent agents' }));
          return;
        }
        const result = await scaffoldAgents(target, opts.force === true);
        recordAgentTarget(target);
        printResult(mode, result, `Scaffolded agent context (${result.written.length} written, ${result.skipped.length} skipped).`);
        return;
      }

      // --show-config: read-only, no SAP call. Works in any mode (TTY / non-TTY).
      if (opts.showConfig === true) {
        try {
          await runInitShowConfig(opts, mode);
        } catch (error: unknown) {
          printError(mode, error);
        }
        return;
      }

      // --unset-*: mutating, needs .abap.json to exist; refuse without --yes in non-TTY.
      const unsetKeys: string[] = [];
      if (opts.unsetPackage === true) unsetKeys.push('package');
      if (opts.unsetTr === true) unsetKeys.push('transport');
      if (opts.unsetSourceDir === true) unsetKeys.push('sourceDir');
      if (unsetKeys.length > 0) {
        try {
          await runInitUnset(unsetKeys, opts.yes === true || opts.nonInteractive === true, mode);
        } catch (error: unknown) {
          printError(mode, error);
        }
        return;
      }

      // Bare `abap init` (no flags) → wizard (TTY).
      // Non-TTY without flags must error: Agent-First does not block on input.
      const hasAnyFlag = Object.keys(opts).length > 0;
      if (!hasAnyFlag) {
        if (!process.stdin.isTTY) {
          printError(mode, new CliError('USAGE',
            'Non-interactive environment detected. Provide flags: --profile/--tr/--package (or --agent).',
            { nextSteps: ["Run 'abap init --profile <name> --yes'.", "Or 'abap init --agent agents'."], example: 'abap init --profile DEV --yes' }));
          return;
        }
        try {
          await runInitWizard(opts, mode);
        } catch (error: unknown) {
          printError(mode, error);
        }
        return;
      }

      try {
        await runInitFromOpts(opts, mode);
      } catch (error: unknown) {
        printError(mode, error);
      }
    });
}