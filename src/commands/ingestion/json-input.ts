import * as fs from 'fs';
import { messages } from '../../lang/en';
import { CliError } from '../../lib/errors';
import { MAX_STDIN_BYTES, readStreamText } from './headless';

/**
 * Structured input for a command: one JSON object, from a file or from stdin.
 *
 * Not for secrets. A connector configuration has its own, stricter path (`headless.ts`:
 * environment variables, `--secrets-stdin`, a mode check on files). What goes through here
 * — a source specification, a formula set, an attribute definition — is not secret, so a
 * plain file is fine and the parser's own message, which says where the JSON is wrong, is
 * shown.
 */

type Obj = Record<string, unknown>;

/** The spellings of the flag pair that carries the input, for messages: `--spec-file`, … */
export interface JsonInputFlags {
  file: string;
  stdin: string;
}

export interface JsonInputOptions {
  file?: string;
  stdin?: boolean;
}

export interface JsonInputDeps {
  stdinIsTTY: boolean;
  readStdin: () => Promise<string>;
  readFile: (path: string) => string;
}

/**
 * The JSON object the user supplied, from exactly one of the file and stdin.
 *
 * Throws a `CliError` when neither or both were given, when the file cannot be read, when
 * stdin is a terminal (it would wait for typing that nobody expects to do), or when the
 * text is not a JSON object.
 */
export async function readJsonInput(
  options: JsonInputOptions,
  flags: JsonInputFlags,
  deps: JsonInputDeps,
): Promise<Obj> {
  const fromFile = options.file !== undefined;
  if (fromFile && options.stdin) {
    throw new CliError(messages.INGESTION_PAYLOAD_CONFLICT(flags.file, flags.stdin));
  }

  let text: string;
  let source: string;
  if (fromFile) {
    const path = options.file as string;
    source = flags.file;
    try {
      text = deps.readFile(path);
    } catch {
      throw new CliError(messages.INGESTION_FILE_UNREADABLE(path));
    }
  } else if (options.stdin) {
    if (deps.stdinIsTTY) throw new CliError(messages.INGESTION_PAYLOAD_STDIN_IS_TTY(flags.stdin));
    source = flags.stdin;
    text = await deps.readStdin();
  } else {
    throw new CliError(messages.INGESTION_PAYLOAD_REQUIRED(flags.file, flags.stdin));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new CliError(
      messages.INGESTION_PAYLOAD_NOT_JSON(source, err instanceof Error ? err.message : String(err)),
    );
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError(messages.INGESTION_PAYLOAD_NOT_OBJECT(source));
  }
  return parsed as Obj;
}

/** The real inputs: the filesystem and the process's stdin. */
export function processJsonInputDeps(flags: JsonInputFlags): JsonInputDeps {
  return {
    stdinIsTTY: process.stdin.isTTY === true,
    readStdin: () => readStreamText(process.stdin, MAX_STDIN_BYTES, flags.stdin),
    readFile: (path) => fs.readFileSync(path, 'utf8'),
  };
}
