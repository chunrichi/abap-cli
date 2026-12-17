/**
 * Lazy facade over `@clack/prompts`.
 *
 * Prompt UI is only needed on interactive paths (`init`, `profile add/set`,
 * `profile delete` without `--yes`). Local commands load the setup flow
 * modules even when they run non-interactively (`profile list`, …), so the
 * import is deferred until a prompt is actually shown.
 */
import type * as ClackPrompts from '@clack/prompts';

/** Return type of the cancel sentinel `@clack/prompts` hands back on Ctrl+C. */
export type PromptCancel = typeof ClackPrompts.CANCEL_SYMBOL;

let loaded: Promise<typeof ClackPrompts> | undefined;

/** Load `@clack/prompts` on first interactive use, then share the module. */
export function loadPrompts(): Promise<typeof ClackPrompts> {
  loaded ??= import('@clack/prompts');
  return loaded;
}

/**
 * True when a prompt result is the cancel sentinel returned on Ctrl+C.
 *
 * `@clack/prompts` returns a private symbol (`CANCEL_SYMBOL`); a prompt's
 * successful result is never a symbol, so type-checking the result keeps the
 * same contract without holding the module loaded.
 */
export function isPromptCancel(value: unknown): boolean {
  return typeof value === 'symbol';
}
