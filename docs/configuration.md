# Configuration

abap-cli keeps configuration in a **user-level** system profile store and a **workspace-level** `.abap.json`. Passwords live in the credential store — the OS keychain when usable, otherwise the encrypted file vault under `~/.abap-cli/vault/` — never in project files. A process can also supply connection information (including the password) through `SAP_*` environment variables; those values are runtime-only and never persisted.

## Configuration Layers

| Layer | File | Content | Secrets |
|-------|------|---------|---------|
| User-level | `~/.abap-cli/systems.json` | Named system profiles (URL, client, user, language) | No |
| Credential store | native OS keychain (`/usr/bin/security` / `cmdkey.exe` / reachable `secret-tool`) or encrypted file vault (`~/.abap-cli/vault/`, `file` backend) | Password per system profile name + session key | Yes |
| Workspace | `<project>/.abap.json` | References a system profile + default transport/package | No |
| Environment | `SAP_*` variables | Optional runtime connection overrides or an env-only `env` connection | Yes (runtime only, never persisted) |

Precedence for credentials: **`SAP_PASSWORD` environment override** > **credential store** for the referenced system name; passwords are also accepted via `--password` on the command line and (interactively) from a TTY prompt.

## System Profiles (`~/.abap-cli/systems.json`)

Created by `abap profile add` and referenced by `abap init --profile <name>`:

```bash
abap profile list                  # List saved profiles (current binding + client/language)
abap profile show dev              # Show profile details (no secrets)
abap profile add dev --url https://sap:44300 --username DEV --password '***'  # Create a profile
abap profile set dev --url https://sap:44300   # Modify a field
abap profile set dev --password '***'          # Update the stored password
abap profile delete dev            # Delete profile + stored password
```

Rules enforced on write (`add` / `set` / `import`):

- **Profile name**: 1–64 chars, letters/digits/`_`/`.`/`-`, must start with a letter or digit. The name is the `systems.json` key and the credential-store account.
- **URL**: stored as `scheme://host[:port]` only. Path/query/fragment from a pasted browser URL are dropped (warning `URL_NORMALIZED`); embedded credentials are rejected. `profile add` never connects — run `abap profile test <name>` to verify.
- **`--schema`**: `abap profile <command> --schema` returns that subcommand's argument/option contract as JSON.

The file is written with mode `0600` (`0700` for the directory), includes a `formatVersion` marker, and is not committed.

## Workspace Config (`.abap.json`)

```json
{
  "system": "dev",
  "transport": "",
  "package": "",
  "sourceDir": ""
}
```

| Field | Purpose |
|-------|---------|
| `system` | Name of the system profile to connect to (required) |
| `transport` | Default transport number used when `--tr` is not given |
| `package` | Default package used by commands that create objects |
| `sourceDir` | Scan root for whole-workspace scans (`push --all` / `check --all|--changed` / `status` / `diff`); falls back to cwd |

The same `abap init` command is also the entry point for **inspecting and clearing** these fields:

```bash
abap init --show-config               # print the current .abap.json (read-only)
abap init --unset-package --yes       # remove the `package` key
abap init --unset-tr --unset-source-dir --yes   # remove multiple keys
abap init --tr DEVK900001 --package ZNEW --yes  # update fields without re-binding the profile
```

Setting fields (`--profile`, `--tr`, `--package`, `--source-dir`) is also done through `abap init`; the command merges with the existing `.abap.json` rather than replacing it.

A template lives at [`.abap.json.example`](../.abap.json.example). This file is gitignored (see `.gitignore`); commit an example, never the real one.

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `SAP_URL` / `SAP_USER` / `SAP_PASSWORD` / `SAP_CLIENT` / `SAP_LANGUAGE` / `SAP_INSECURE` / `SAP_CA` | Runtime connection overrides / env-only `env` connection (see below); `SAP_URL` / `SAP_USER` / `SAP_CLIENT` / `SAP_LANGUAGE` are also read by `abap init` when creating a profile |
| `SAP_TRANSPORT` / `SAP_PACKAGE` | Workspace defaults when `.abap.json` leaves `transport` / `package` empty (also read by `abap init`) |
| `SAP_TIER` | Runtime safety-tier override: `dev` (full access), `qa` (read + execute, no SAP writes) or `prod` (read-only). Overrides the profile's stored `tier`; enforced before any SAP call |
| `NODE_TLS_REJECT_UNAUTHORIZED` | Set to `0` for self-signed certs (development only); `SAP_INSECURE` overrides it per process |
| `ABAP_CLI_KEYCHAIN_BACKEND` | Force the credential store backend: `file` (encrypted vault), `native` (OS keychain helper), `keytar` (legacy optional dependency), `none` (CI/tests), `fixture` (tests only). Default: usable native helper first, then `file` |
| `ABAP_CLI_SESSION_POLICY` | `reuse` (default) or `always-logout`; overrides `.abap.json#sap.sessionPolicy` |
| `ABAP_CLI_SESSION_DIR` | Explicit session-store directory (durable path; agent sandboxes / CI that need a fixed location) |
| `ABAP_CLI_SESSION_KEY_MODE` | Set to `derived` to force the PBKDF2-derived jar key without a credential store (tests / CI) |

### Environment-provided connections (`SAP_*`)

Connection information can come from the process environment instead of a stored profile. Values are read at run time and never written to `systems.json`, `.abap.json` or the credential store:

| Variable | Effect |
|---|---|
| `SAP_URL` | Overrides the profile URL (normalized to `scheme://host[:port]`, path/query dropped) |
| `SAP_USER` | Overrides the SAP username |
| `SAP_PASSWORD` | Overrides the stored password and skips the credential store entirely; never persisted |
| `SAP_CLIENT` | Overrides the client (3 digits) |
| `SAP_LANGUAGE` | Overrides the language (2 letters) |
| `SAP_INSECURE` | `1` / `true` / `yes` skip TLS verification; `0` / `false` / `no` force verification on |
| `SAP_CA` | Path to a PEM CA certificate for TLS verification |
| `SAP_TRANSPORT` / `SAP_PACKAGE` | Workspace defaults used when `.abap.json` does not set `transport` / `package` |
| `SAP_TIER` | Overrides the profile's safety tier (`dev` / `qa` / `prod`; default `dev`). Mixed-case values are normalized; an invalid value fails with `CONFIG_ERROR` (`details.env: SAP_TIER`). The gate runs before the command action: `qa` blocks SAP writes, `prod` blocks writes and ABAP execution with `TIER_BLOCKED` (exit 7) |

Resolution rules:

1. **Stored profile + env overrides** — when `.abap.json` binds a profile (`system`), env variables override only the fields they set; workspace `transport` / `package` stay authoritative over `SAP_TRANSPORT` / `SAP_PACKAGE`.
2. **Env-only connection (`env`)** — when there is no bound profile (no `.abap.json`, or `system` absent / `"env"`), `SAP_URL` + `SAP_USER` define a complete connection reported as profile `env`; `SAP_CLIENT` defaults to `100` and `SAP_LANGUAGE` to `EN`. No `systems.json` is required.
3. **Password precedence** — `SAP_PASSWORD` > credential store. When it is set, the credential store is not consulted at all: containers, CI and sandboxed shells with no keychain or vault still connect (session reuse degrades to the derived key when no store is usable).
4. **Validation** — invalid values fail with `CONFIG_ERROR` naming the variable (`details.env`), e.g. `Invalid SAP_CLIENT: expected a 3-digit client`. A partial env-only connection (`SAP_URL` without `SAP_USER`) reports the missing variable instead of `Missing "system" in .abap.json`.
5. **Not persisted** — environment values are process-local; `profile add/set/export` still manage stored profiles and `profile export --with-passwords` exports only stored passwords. `profile show` lists active overrides (`envOverrides`) and reports `password: "env"` when `SAP_PASSWORD` is set; `doctor` reports `env.connection` (variable names only, never values).

A workspace can explicitly bind the env connection with `{"system": "env"}` in `.abap.json`; `abap profile test env` probes the env connection. A workspace that names a missing stored profile keeps failing with `CONFIG_ERROR` even when env is complete — point it at `"env"` or fix the profile.

### Profile safety tiers

Stored profiles accept an optional `tier` (`dev` default, `qa`, `prod`) set with `abap profile add/set --tier`. Tiers are enforced by the root `preAction` gate before any SAP call: `dev` allows read/execute/write; `qa` allows read/execute and blocks writes; `prod` allows read-only commands and blocks writes plus ABAP execution (`run`, `run-report`, `test`, `project gate`). Local commands and `--schema` are always allowed; documented `--dry-run` previews and `deploy --diff`/`deploy status` count as read-only. A blocked command fails with `TIER_BLOCKED` (exit 7). The tier is a local accidental-write guard, not an access-control boundary — see [wiki/commands/profile.md](../wiki/commands/profile.md).

### Session store

The CLI reuses one SAP HTTP session across commands through an encrypted jar
(`<system-hash>.json`, AES-256-GCM, key in the credential store). The store is
resolved in this order:

1. `ABAP_CLI_SESSION_DIR` (explicit override);
2. `~/.abap-cli/sessions` (normal development machines);
3. `<workspace>/.abap-cli/sessions` (sandboxed agents / CI where `$HOME` is read-only; the directory is self-ignored with `.gitignore` = `*`, mode 0700/0600).

`$TMPDIR` is deliberately **not** used: a temp directory cannot be proven readable by the next process, and treating it as durable is how one orphan SAP session per command used to accumulate. When no store is writable the session layer degrades to "login + session close per command" (SM04 does not grow) and reports `SESSION_REUSE_DISABLED` in `meta.warnings`. Inspect the effective store with `abap session info --json`; reset it with `abap session reset --yes`.

Passwords come from `SAP_PASSWORD` (runtime-only override), the credential store, `--password`, or a TTY prompt. Only `SAP_PASSWORD` is read from the environment; there are no `BTP_PASSWORD` overrides.

Credentials are resolved **lazily** for metadata-only commands (`--help`, `types`, `init --show-config`), which never touch the credential store and cannot trigger a macOS keychain prompt. Password paths (`profile add / set / show / delete / export`, `init --test-*`) do access it. Set `ABAP_CLI_KEYCHAIN_BACKEND=none` to disable credential storage entirely (CI/tests); credential-writing commands then fail with `CONFIG_ERROR` instead of prompting.

On macOS the default backend is the native `security` CLI. Entries it creates are owned by `/usr/bin/security` (Apple-signed), so reading them never triggers the keychain authorization dialog. That dialog appears for entries created by another application whose code identity no longer matches — the legacy `keytar` backend binds entries to the node binary, so every node upgrade invalidates them. Re-store the password once in a normal terminal to migrate:

```bash
abap profile set <name> --password '<pwd>'                              # recreates the item, trusted by security
security delete-generic-password -a abap-cli/session-key -s abap-cli    # next abap command recreates it
```

Sandboxed/agent shells cannot write the login keychain (`Operation not permitted`); run credential-writing commands from a normal terminal. Reads work from sandboxed shells.

### Headless Linux servers (encrypted file vault)

The default backend order is: usable native OS keychain first (macOS `security`, Windows `cmdkey.exe`, or a Linux `secret-tool` that can actually reach a Secret Service), then the encrypted file vault, then explicit `keytar`. On a headless Linux server or container without a D-Bus Secret Service, `abap-cli` automatically uses the file vault — install no packages and start no keyring daemon:

```
~/.abap-cli/vault/key                    random 32-byte AES key (0600)
~/.abap-cli/vault/secrets/<sha256>.json  AES-256-GCM envelope per secret (0600)
```

The directory is `0700`, every file `0600`, and plaintext passwords never touch disk (each entry is bound to its profile account and kind via AEAD associated data). The vault is local to one OS user and works the same way on Linux, macOS and Windows; it protects against accidental disclosure / backups and file swapping, not against a process running as the same OS user (that user can read the key file). Use `ABAP_CLI_KEYCHAIN_BACKEND=file` to force it on any platform, or `ABAP_CLI_KEYCHAIN_BACKEND=none` to disable it. Delete `~/.abap-cli/vault` and re-store passwords to rotate the vault.

A template lives at [`.env.example`](../.env.example). `.env` files are gitignored.

## Transport Resolution Order

When a command accepts `--tr`:

1. `--tr <number>` (explicit CLI option)
2. `.abap.json` `transport` (default)
3. The user's first open (modifiable) request, from `userTransports`
4. Otherwise error: `NO_TRANSPORT` — create one with `abap transport create`

> Note: A local request created under `$TMP` does **not** appear in the workbench modifiable list, so automatic resolution will not find it — pass it explicitly with `--tr`.

**`abap push` resolves per object, not once per run** — an object already assigned to a request reuses that request (a different `--tr` is rejected with `VALIDATION_ERROR`; see [Commands](commands.md)), and objects in `$TMP` push with no transport at all. The order above applies only to unbound non-`$TMP` objects.

## Credentials & Security

- Passwords are stored in the credential store — native OS keychain when usable (native `security` / `cmdkey.exe` / reachable `secret-tool`), otherwise the encrypted file vault under `~/.abap-cli/vault/`; `keytar` is opt-in via `ABAP_CLI_KEYCHAIN_BACKEND=keytar`. Entries are keyed by system profile name.
- `SAP_PASSWORD` (and the other `SAP_*` connection variables) are an opt-in runtime source for containers / CI / agent hosts: values live only in the process environment, are visible to same-user processes and inherited children (like any environment variable), and are never written to disk or echoed by `profile show` / `doctor`.
- Linux servers without a Secret Service (D-Bus keyring) use the file vault automatically; `doctor` reports the active backend (`file` or `native-linux`). The `secret-tool` probe uses a real lookup instead of `--help` (which exits 2 on Ubuntu) and treats D-Bus errors as `CONFIG_ERROR` rather than "password not stored".
- On macOS, keychain items created by an older `keytar`-backed version keep their old access list; re-run `abap profile set <name> --password` once to recreate them under `/usr/bin/security` and stop the authorization dialog.
- Credentials never appear in command output or error messages
- `.env`, `.abap.json`, and `~/.abap-cli/` are excluded from version control
- Give agents the minimum SAP authorizations they need (least-privilege users; see `AGENTS.md`)
