import { messages } from '../../lang/en';
import { cleanText } from '../../lib/connector-form/text';
import { ApiError, CliError } from '../../lib/errors';
import { color, logInfo } from '../../lib/logger';
import { createSpinner } from '../../lib/ui';
import { inquirerPrompter } from './prompter';
import { ingestionGate } from './runtime';

/** The rule under a heading, as every ingestion listing draws it. */
export const RULE = '──────────────────────────────────────';

/** Largest `--limit` a listing accepts. */
export const MAX_LIMIT = 1000;
const DEFAULT_LIMIT = 20;

/** Run one API step behind the enabled gate, with a spinner that never outlives it. */
export async function step<T>(
  text: string,
  json: boolean | undefined,
  action: () => Promise<T>,
): Promise<T> {
  const spinner = createSpinner(text, { silent: json });
  try {
    return await ingestionGate.guard(action);
  } finally {
    spinner.stop();
  }
}

/**
 * Turn the API's 404 into the sentence that names what was not found. The gate has already
 * told "not entitled" apart from the rest, so a 404 that reaches here is about the ID.
 */
export async function orNotFound<T>(action: () => Promise<T>, message: () => string): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (err instanceof ApiError && err.statusCode === 404) throw new CliError(message());
    throw err;
  }
}

/** A required flag's value, trimmed, or the message that says what to run to find one. */
export function requireOption(value: string | undefined, message: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new CliError(message);
  return trimmed;
}

/** A sync job ID, which is numeric where every other ingestion ID is a UUID. */
export function parseSyncId(value: string | undefined): number {
  const raw = requireOption(value, messages.INGESTION_SYNC_REQUIRED);
  const parsed = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new CliError(messages.INGESTION_SYNC_INVALID(raw));
  }
  return parsed;
}

/** `--limit`, defaulting to a page of the most recent items. */
export function parseLimit(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  const parsed = /^\d+$/.test(value.trim()) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
    throw new CliError(messages.INGESTION_LIMIT_INVALID(MAX_LIMIT));
  }
  return parsed;
}

/**
 * Settle whether a delete goes ahead.
 *
 * `--force` skips the question but still states the consequence, so a scripted delete
 * records what it did. Without it a terminal is asked; no terminal, or `--json`, which
 * promises no prompts, is refused rather than guessed at. Declining is not an error.
 */
export async function confirmDelete(
  what: string,
  consequence: string,
  options: { force?: boolean; json?: boolean },
): Promise<boolean> {
  if (options.force) {
    if (!options.json) logInfo(`\n  ${color('90', consequence)}`);
    return true;
  }
  if (options.json || process.stdin.isTTY !== true) {
    throw new CliError(messages.INGESTION_DELETE_NEEDS_FORCE(what));
  }
  const confirmed = await inquirerPrompter.confirm({
    message: messages.INGESTION_DELETE_PROMPT(what),
    default: false,
  });
  if (!confirmed) logInfo(`\n  ${messages.INGESTION_DELETE_CANCELLED}\n`);
  return confirmed;
}

/** The most reasons printed for one failure. */
const MAX_REASONS = 20;
const MAX_DETAILS = 160;

/** One entry of a validation failure's list, as a line for a person. */
function reasonLine(entry: unknown): string | undefined {
  if (entry === null || typeof entry !== 'object') return undefined;
  const { reason, message, details } = entry as Record<string, unknown>;
  if (typeof reason !== 'string' && typeof message !== 'string') return undefined;
  const parts = [
    typeof reason === 'string' ? reason : '',
    typeof message === 'string' ? message : '',
  ]
    .filter(Boolean)
    .join(': ');
  let extra = '';
  if (details !== null && typeof details === 'object' && Object.keys(details).length > 0) {
    const json = JSON.stringify(details);
    extra = ` ${json.length > MAX_DETAILS ? `${json.slice(0, MAX_DETAILS)}…` : json}`;
  }
  return cleanText(`${parts}${extra}`);
}

/**
 * Show a validation failure's own reasons.
 *
 * A request the server refuses as invalid (400 or 422) lists what is wrong under
 * `details.errors`, and that list is what the user needs: the message alone is only "source
 * spec validation error". Reasons are printed as the server words them, cleaned, and capped.
 * A failure without such a list, or any other status, passes through untouched.
 */
export async function orInvalid<T>(action: () => Promise<T>, what: string): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (err instanceof ApiError && (err.statusCode === 400 || err.statusCode === 422)) {
      const details = err.body?.details;
      const list = (details as { errors?: unknown } | undefined)?.errors;
      if (Array.isArray(list)) {
        const lines = list.map(reasonLine).filter((line): line is string => line !== undefined);
        if (lines.length > 0) {
          throw new CliError(
            messages.INGESTION_REQUEST_INVALID(
              what,
              lines.slice(0, MAX_REASONS),
              Math.max(0, lines.length - MAX_REASONS),
            ),
          );
        }
      }
    }
    throw err;
  }
}

/**
 * Turn "a change is already in progress" into the sentence for this command. Matched on the
 * API's stable code, not on its wording.
 */
export async function orBusy<T>(action: () => Promise<T>, message: () => string): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (
      err instanceof ApiError &&
      err.statusCode === 409 &&
      err.body?.error === 'resource_change_in_progress'
    ) {
      throw new CliError(message());
    }
    throw err;
  }
}
