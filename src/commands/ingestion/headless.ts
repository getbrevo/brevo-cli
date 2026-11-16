import * as fs from 'node:fs';
import {
  coerceInput,
  pathKey,
  rootNodes,
  selectedBranch,
  type Answers,
  type FieldError,
  type FieldNode,
  type FormModel,
  type FormNode,
  type OneOfNode,
} from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { messages } from '../../lang/en';

/**
 * Collecting a connector configuration without prompts.
 *
 * A configuration has two kinds of field and they travel by different channels, on purpose:
 *
 * - **Non-secret** fields: `--field key=value`, `--config-file`, or `--secrets-stdin`.
 * - **Secret** fields (`airbyte_secret` in the connector's spec): an environment variable
 *   per field ({@link secretEnvName}) or `--secrets-stdin`. Never `--field`, which would put
 *   the value in argv — shell history, `ps`, and anything an agent runs. `--config-file`
 *   refuses secrets unless `--allow-secrets-in-file` is passed *and* the file is private.
 *
 * Where a field is given more than once the more explicit channel wins:
 * `--field` > `--secrets-stdin` > environment > `--config-file`.
 *
 * Nothing here ever puts a supplied value into an error: messages name fields, env vars and
 * paths only. That includes JSON parse failures, whose own message can quote the input.
 */

export const INGESTION_ENV_PREFIX = 'BREVO_INGESTION_FIELD_';

/** A connector configuration is small; this bounds what a runaway pipe can make us buffer. */
export const MAX_STDIN_BYTES = 1024 * 1024;

/** Keys that would reach `Object.prototype` if used to index a plain object. */
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The environment variable that carries a secret field: the field's path, each segment
 * upper-cased with anything outside `A-Z0-9` turned into `_`, segments joined by `__`.
 * `password` → `BREVO_INGESTION_FIELD_PASSWORD`;
 * `tunnel_method.ssh_key` → `BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY`.
 */
export function secretEnvName(path: string[]): string {
  const segments = path.map((segment) => segment.toUpperCase().replaceAll(/[^A-Z0-9]/g, '_'));
  return `${INGESTION_ENV_PREFIX}${segments.join('__')}`;
}

/** Something a value can be supplied for: a field, or a `oneOf`'s discriminator. */
interface Entry {
  path: string[];
  /** Absent for a discriminator, which is a plain string. */
  field?: FieldNode;
  /** The `oneOf` branches that must be selected for this entry to apply. */
  via: Array<{ node: OneOfNode; branch: string }>;
}

function collectEntries(nodes: FormNode[], via: Entry['via'], out: Entry[]): void {
  for (const node of nodes) {
    switch (node.node) {
      case 'field':
        out.push({ path: node.path, field: node, via });
        break;
      case 'object':
        collectEntries(node.children, via, out);
        break;
      case 'oneOf':
        out.push({ path: [...node.path, node.discriminator], via });
        for (const branch of node.branches) {
          collectEntries(branch.children, [...via, { node, branch: branch.value }], out);
        }
        break;
    }
  }
}

interface EntryIndex {
  /** By dotted path. A path two entries share is `ambiguous`. */
  byKey: Map<string, Entry | 'ambiguous'>;
  all: Entry[];
}

function indexModel(model: FormModel): EntryIndex {
  const all: Entry[] = [];
  collectEntries(rootNodes(model), [], all);
  const byKey = new Map<string, Entry | 'ambiguous'>();
  for (const entry of all) {
    const key = pathKey(entry.path);
    byKey.set(key, byKey.has(key) ? 'ambiguous' : entry);
  }
  return { byKey, all };
}

function guardKeys(path: string[]): void {
  const bad = path.find((segment) => BLOCKED_KEYS.has(segment));
  if (bad !== undefined) throw new CliError(messages.INGESTION_FORBIDDEN_KEY(cleanText(bad)));
}

function setAt(answers: Obj, path: string[], value: unknown): void {
  guardKeys(path);
  let cursor = answers;
  for (const segment of path.slice(0, -1)) {
    const next = cursor[segment];
    if (isObj(next)) {
      cursor = next;
    } else {
      const created: Obj = {};
      cursor[segment] = created;
      cursor = created;
    }
  }
  cursor[path[path.length - 1]!] = value;
}

function getAt(answers: unknown, path: string[]): unknown {
  let cursor: unknown = answers;
  for (const segment of path) {
    if (!isObj(cursor)) return undefined;
    cursor = cursor[segment];
  }
  return cursor;
}

/** `over` wins; objects merge recursively; prototype-reaching keys are dropped. */
function merge(base: Obj, over: Obj): Obj {
  const out: Obj = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (BLOCKED_KEYS.has(key)) continue;
    const existing = out[key];
    out[key] = isObj(existing) && isObj(value) ? merge(existing, value) : value;
  }
  return out;
}

function reachable(entry: Entry, answers: Obj): boolean {
  return entry.via.every(
    ({ node, branch }) => selectedBranch(node, getAt(answers, node.path)).branch.value === branch,
  );
}

function describePath(path: string[]): string {
  return path.map((segment) => cleanText(segment)).join('.');
}

// ---- --field ---------------------------------------------------------------------------

function fromFieldFlags(index: EntryIndex, flags: string[], problems: string[]): Obj {
  const answers: Obj = {};
  for (const flag of flags) {
    const eq = flag.indexOf('=');
    if (eq <= 0) {
      // Not echoed: a value typed without its key could be a secret.
      problems.push(messages.INGESTION_FIELD_FLAG_FORMAT);
      continue;
    }
    const key = flag.slice(0, eq).trim();
    const raw = flag.slice(eq + 1);
    const shown = cleanText(key);
    const found = index.byKey.get(key);

    if (found === undefined) {
      const valid = index.all.filter((e) => !e.field?.secret).map((e) => describePath(e.path));
      problems.push(messages.INGESTION_FIELD_UNKNOWN(shown, valid));
      continue;
    }
    if (found === 'ambiguous') {
      problems.push(messages.INGESTION_FIELD_AMBIGUOUS(shown));
      continue;
    }
    if (found.field?.secret) {
      problems.push(messages.INGESTION_SECRET_ON_FLAG(shown, secretEnvName(found.path)));
      continue;
    }

    if (!found.field) {
      // A discriminator: a plain string, checked against the branches later.
      setAt(answers, found.path, raw);
      continue;
    }
    const result = coerceInput(found.field, raw);
    if (!result.ok) {
      problems.push(`--field ${shown}: ${result.error}`);
    } else if (result.value !== undefined) {
      setAt(answers, found.path, result.value);
    }
  }
  return answers;
}

// ---- environment -----------------------------------------------------------------------

function fromEnvironment(
  index: EntryIndex,
  env: NodeJS.ProcessEnv,
  alreadyAnswered: Obj,
  problems: string[],
): Obj {
  const answers: Obj = {};
  for (const entry of index.all) {
    const field = entry.field;
    if (!field?.secret || field.fixed) continue;
    const name = secretEnvName(entry.path);
    const raw = env[name];
    if (raw === undefined || raw === '') continue;
    // A variable for a `oneOf` branch that is not the selected one is ignored, not an
    // error: it may simply be exported for another connection.
    if (!reachable(entry, alreadyAnswered)) continue;
    const result = coerceInput(field, raw);
    if (!result.ok) {
      problems.push(`${name}: ${result.error}`);
    } else if (result.value !== undefined) {
      setAt(answers, entry.path, result.value);
    }
  }
  return answers;
}

// ---- JSON sources ----------------------------------------------------------------------

function parseJsonObject(text: string, source: string): Obj {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliError(messages.INGESTION_INPUT_NOT_JSON(source));
  }
  if (!isObj(parsed)) throw new CliError(messages.INGESTION_INPUT_NOT_OBJECT(source));
  return parsed;
}

/** Dotted paths of every secret field present in a nested answers object. */
function secretsPresent(index: EntryIndex, value: Obj, prefix: string[] = []): string[] {
  const found: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const path = [...prefix, key];
    const entry = index.byKey.get(pathKey(path));
    if (entry && entry !== 'ambiguous' && entry.field?.secret) {
      found.push(describePath(path));
    } else if (isObj(child) && !(entry && entry !== 'ambiguous' && entry.field)) {
      found.push(...secretsPresent(index, child, path));
    }
  }
  return found;
}

// ---- public ----------------------------------------------------------------------------

export interface HeadlessOptions {
  /** Each `--field` occurrence, as typed. */
  fields?: string[];
  configFile?: string;
  allowSecretsInFile?: boolean;
  secretsStdin?: boolean;
}

export interface HeadlessDeps {
  env: NodeJS.ProcessEnv;
  stdinIsTTY: boolean;
  readStdin: () => Promise<string>;
  readFile: (path: string) => string;
  /** The file's permission bits, or undefined where there are none to check. */
  fileMode: (path: string) => number | undefined;
}

/**
 * Everything the user supplied without being prompted, as answers shaped like the
 * configuration. Not validated beyond what coercion needs — `buildConfiguration` does that.
 *
 * Throws a `CliError` listing every problem found with the *inputs themselves* (a malformed
 * flag, a secret on the command line, an unreadable file), so one run reports them all.
 */
export async function gatherAnswers(
  model: FormModel,
  options: HeadlessOptions,
  deps: HeadlessDeps,
): Promise<Answers> {
  const index = indexModel(model);
  const problems: string[] = [];

  let fromFile: Obj = {};
  if (options.configFile) {
    const path = options.configFile;
    let text: string;
    try {
      text = deps.readFile(path);
    } catch {
      throw new CliError(messages.INGESTION_FILE_UNREADABLE(path));
    }
    fromFile = parseJsonObject(text, '--config-file');

    if (options.allowSecretsInFile) {
      const mode = deps.fileMode(path);
      if (mode !== undefined && (mode & 0o077) !== 0) {
        throw new CliError(
          messages.INGESTION_FILE_TOO_OPEN(path, (mode & 0o777).toString(8).padStart(4, '0')),
        );
      }
    } else {
      const present = secretsPresent(index, fromFile);
      if (present.length > 0) throw new CliError(messages.INGESTION_FILE_HAS_SECRETS(present));
    }
  }

  let fromStdin: Obj = {};
  if (options.secretsStdin) {
    if (deps.stdinIsTTY) throw new CliError(messages.INGESTION_STDIN_IS_TTY);
    fromStdin = parseJsonObject(await deps.readStdin(), '--secrets-stdin');
  }

  const fromFlags = fromFieldFlags(index, options.fields ?? [], problems);
  const explicit = merge(merge(fromFile, fromStdin), fromFlags);
  const fromEnv = fromEnvironment(index, deps.env, explicit, problems);

  if (problems.length > 0) throw new CliError(messages.INGESTION_INPUT_PROBLEMS(problems));

  // Precedence, lowest first: file < environment < stdin < --field.
  return merge(merge(fromFile, fromEnv), merge(fromStdin, fromFlags));
}

/**
 * The validation errors of a configuration, one line each, for a person to read. A missing
 * secret says which variable would supply it. Field names come from the (server-provided)
 * spec and are cleaned before printing; no answer's value appears.
 */
export function formatFieldErrors(model: FormModel, errors: FieldError[]): string[] {
  const index = indexModel(model);
  return errors.map((error) => {
    const entry = index.byKey.get(pathKey(error.path));
    const hint =
      entry && entry !== 'ambiguous' && entry.field?.secret && error.message === 'is required'
        ? ` (${messages.INGESTION_SECRET_HINT(secretEnvName(entry.path))})`
        : '';
    return `${describePath(error.path)} ${cleanText(error.message)}${hint}`;
  });
}

export async function readStreamText(
  stream: AsyncIterable<Buffer | string>,
  maxBytes: number = MAX_STDIN_BYTES,
  source = '--secrets-stdin',
): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > maxBytes) throw new CliError(messages.INGESTION_STDIN_TOO_LARGE(maxBytes, source));
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The real inputs: the process's environment, stdin, and the filesystem. */
export function processHeadlessDeps(): HeadlessDeps {
  return {
    env: process.env,
    stdinIsTTY: process.stdin.isTTY === true,
    readStdin: () => readStreamText(process.stdin),
    readFile: (path) => fs.readFileSync(path, 'utf8'),
    fileMode: (path) => (process.platform === 'win32' ? undefined : fs.statSync(path).mode),
  };
}
