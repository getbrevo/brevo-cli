import { cleanText } from './text';
import type { FieldNode, PrimitiveKind, Scalar } from './types';

export type CoerceResult = { ok: true; value: unknown } | { ok: false; error: string };

const INTEGER = /^[+-]?\d+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0']);

function isValidDate(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function isValidDateTime(text: string): boolean {
  return DATE_TIME.test(text) && isValidDate(text.slice(0, 10)) && !Number.isNaN(Date.parse(text));
}

/** A bare date is accepted for a `date-time` field and means midnight UTC, as the web form sends. */
export function normalizeDateTime(text: string): string {
  return DATE.test(text) ? `${text}T00:00:00Z` : text;
}

function listOptions(options: Scalar[]): string {
  return options.map((o) => cleanText(String(o))).join(', ');
}

/** Why `value` is not a valid `kind`, or undefined if it is. Never echoes the value. */
function problemWithScalar(
  kind: PrimitiveKind | 'enum',
  options: Scalar[] | undefined,
  value: unknown,
): string | undefined {
  if (options) {
    return options.includes(value as Scalar)
      ? undefined
      : `must be one of: ${listOptions(options)}`;
  }
  switch (kind) {
    case 'string':
      return typeof value === 'string' ? undefined : 'must be text';
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value)
        ? undefined
        : 'must be a whole number';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'must be a number';
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'must be true or false';
    default:
      return undefined;
  }
}

/**
 * Why a typed `value` is not acceptable for `field`, or undefined if it is.
 *
 * The message says what was wrong and never what was typed: a rejected password must not
 * come back out in an error line.
 */
export function validateValue(field: FieldNode, value: unknown): string | undefined {
  switch (field.kind) {
    case 'json':
      return value === undefined ? 'is required' : undefined;

    case 'array': {
      if (!Array.isArray(value)) return 'must be a list';
      const itemKind = field.itemKind ?? 'string';
      for (const [index, item] of value.entries()) {
        const problem = problemWithScalar(itemKind, field.itemOptions, item);
        if (problem) return `item ${index + 1} ${problem}`;
      }
      return undefined;
    }

    case 'enum':
      return problemWithScalar('enum', field.options, value);

    default: {
      const problem = problemWithScalar(field.kind, undefined, value);
      if (problem) return problem;
      if (typeof value === 'string') {
        if (field.format === 'date-time' && !isValidDateTime(value)) {
          return 'must be an ISO 8601 date-time, for example 2024-01-31T00:00:00Z';
        }
        if (field.format === 'date' && !isValidDate(value)) {
          return 'must be a date like 2024-01-31';
        }
        if (field.pattern && !field.pattern.test(value)) {
          return `must match ${field.patternHint ?? field.pattern.source}`;
        }
      }
      if (typeof value === 'number') {
        if (field.minimum !== undefined && value < field.minimum) {
          return `must be at least ${field.minimum}`;
        }
        if (field.maximum !== undefined && value > field.maximum) {
          return `must be at most ${field.maximum}`;
        }
      }
      return undefined;
    }
  }
}

function parseScalar(kind: PrimitiveKind | 'enum', options: Scalar[] | undefined, raw: string) {
  const text = raw.trim();
  if (options) {
    // Match on the text the user sees, so `5432` selects the number 5432 and not a string.
    const match = options.find((option) => String(option) === text);
    return match === undefined ? text : match;
  }
  switch (kind) {
    case 'integer':
      return INTEGER.test(text) ? Number(text) : text;
    case 'number':
      return text !== '' && Number.isFinite(Number(text)) ? Number(text) : text;
    case 'boolean': {
      const word = text.toLowerCase();
      if (TRUE_WORDS.has(word)) return true;
      if (FALSE_WORDS.has(word)) return false;
      return text;
    }
    default:
      return raw;
  }
}

/**
 * Turn what a user typed into the field's typed value, and validate it.
 *
 * An empty answer is `{ ok: true, value: undefined }` — "left blank" — and it is the
 * caller's business whether blank is acceptable (a required field) or means "use the
 * default". Lists accept `a, b, c` or a JSON array (use the latter when an item contains a
 * comma); `json` fields take JSON.
 */
export function coerceInput(field: FieldNode, raw: string): CoerceResult {
  const text = raw.replace(/\r?\n$/, '');
  if (text.trim() === '') return { ok: true, value: undefined };

  let value: unknown;
  switch (field.kind) {
    case 'json':
      try {
        value = JSON.parse(text);
      } catch {
        return { ok: false, error: 'must be valid JSON' };
      }
      break;

    case 'array': {
      const itemKind = field.itemKind ?? 'string';
      let items: unknown[];
      if (text.trim().startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (!Array.isArray(parsed)) return { ok: false, error: 'must be a list' };
          items = parsed;
        } catch {
          return { ok: false, error: 'must be a comma-separated list or a JSON array' };
        }
      } else {
        items = text
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item !== '')
          .map((item) => parseScalar(itemKind, field.itemOptions, item));
      }
      value = items;
      break;
    }

    case 'enum':
      value = parseScalar('enum', field.options, text);
      break;

    default:
      value = parseScalar(field.kind, undefined, text);
      if (typeof value === 'string' && field.format === 'date-time') {
        value = normalizeDateTime(value.trim());
      }
      break;
  }

  const problem = validateValue(field, value);
  return problem ? { ok: false, error: problem } : { ok: true, value };
}
