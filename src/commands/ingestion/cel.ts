import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import type {
  IngestionCelConfig,
  IngestionFieldMap,
  IngestionFormulaError,
  IngestionFormulaMap,
  IngestionFormulaResult,
} from '../../types';
import { processJsonInputDeps, readJsonInput, type JsonInputFlags } from './json-input';
import { ingestionService } from './runtime';
import { orNotFound, requireOption, RULE, step } from './shared';

/**
 * The commands that take field types and formulas: the CEL editor configuration, formula
 * validation, and the attributes a field can fill.
 *
 * Both inputs are JSON objects read from a file or from stdin, and neither is secret. A
 * `fields` file is the map itself (`{ "email": { "type": "string" } }`). The service types
 * it as the same field map a stream's schema uses, so a stream's `fields` should serve, but
 * that has not been checked against live output. A `formulas` file maps a field name to a CEL
 * expression written as a string. Only one of the two can come from stdin.
 */

const FIELDS_FLAGS: JsonInputFlags = { file: '--fields-file', stdin: '--fields-stdin' };
const FORMULAS_FLAGS: JsonInputFlags = { file: '--formulas-file', stdin: '--formulas-stdin' };

export interface FormulaInputOptions {
  fieldsFile?: string;
  fieldsStdin?: boolean;
  formulasFile?: string;
  formulasStdin?: boolean;
  json?: boolean;
}

function assertOneStdin(options: FormulaInputOptions): void {
  if (options.fieldsStdin && options.formulasStdin) {
    throw new CliError(messages.INGESTION_CEL_STDIN_CONFLICT);
  }
}

async function readFields(options: FormulaInputOptions): Promise<IngestionFieldMap> {
  const raw = await readJsonInput(
    { file: options.fieldsFile, stdin: options.fieldsStdin },
    FIELDS_FLAGS,
    processJsonInputDeps(FIELDS_FLAGS),
  );
  return raw as IngestionFieldMap;
}

/**
 * The formulas, or `undefined` when none were given and none are required.
 *
 * Each must be a string. The OpenAPI file documents an object (`{ expression }`) that the
 * service does not decode, so someone following it would otherwise meet an opaque 400.
 */
async function readFormulas(
  options: FormulaInputOptions,
  required: boolean,
): Promise<IngestionFormulaMap | undefined> {
  const given = options.formulasFile !== undefined || options.formulasStdin === true;
  if (!given && !required) return undefined;

  const raw = await readJsonInput(
    { file: options.formulasFile, stdin: options.formulasStdin },
    FORMULAS_FLAGS,
    processJsonInputDeps(FORMULAS_FLAGS),
  );
  const notStrings = Object.entries(raw)
    .filter(([, expression]) => typeof expression !== 'string')
    .map(([name]) => cleanText(name));
  if (notStrings.length > 0)
    throw new CliError(messages.INGESTION_FORMULAS_NOT_STRINGS(notStrings));
  return raw as IngestionFormulaMap;
}

/** A server-provided string for the terminal, or '' when it is not one. */
function text(value: unknown): string {
  return typeof value === 'string' ? cleanText(value) : '';
}

/** A variable's type: the API serves it as `{ ref: 'int' }`, a bare string is taken as it is. */
function typeLabel(type: unknown): string {
  if (type !== null && typeof type === 'object') return text((type as { ref?: unknown }).ref);
  return text(type);
}

/** Names on as few lines as fit, indented, for a long list that is read rather than scanned. */
function wrapList(items: string[], indent = 4, width = 76): string[] {
  const lines: string[] = [];
  let line = '';
  for (const item of items) {
    const next = line ? `${line}, ${item}` : item;
    if (line && indent + next.length > width) {
      lines.push(`${' '.repeat(indent)}${line},`);
      line = item;
    } else {
      line = next;
    }
  }
  if (line) lines.push(`${' '.repeat(indent)}${line}`);
  return lines;
}

export const celConfigCommand = withCommandHandler(
  async (options: FormulaInputOptions): Promise<void> => {
    const fields = await readFields(options);

    const config = await step(messages.INGESTION_CEL_CONFIG_FETCHING, options.json, () =>
      ingestionService.getCelConfig(fields),
    );

    if (options.json) {
      jsonOutput(config);
      return;
    }

    const list = (key: keyof IngestionCelConfig): Record<string, unknown>[] =>
      Array.isArray(config?.[key]) ? (config[key] as Record<string, unknown>[]) : [];
    const sections: [
      string,
      Record<string, unknown>[],
      (item: Record<string, unknown>) => string,
    ][] = [
      ['Variables', list('variables'), (v) => `${text(v.name)}  ${color('90', typeLabel(v.type))}`],
      ['Functions', list('functions'), (f) => text(f.name) || text(f.id)],
      ['Operators', list('operators'), (o) => text(o.symbol) || text(o.id)],
    ];

    logInfo(`\n  ${messages.INGESTION_CEL_CONFIG_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n`);
    for (const [title, items, label] of sections) {
      process.stdout.write(
        `\n  ${color('1', messages.INGESTION_CEL_CONFIG_SECTION(title, items.length))}\n`,
      );
      const labels = items.map(label).filter((entry) => entry.trim() !== '');
      if (title === 'Variables') {
        for (const entry of labels) process.stdout.write(`    ${entry}\n`);
      } else {
        for (const line of wrapList(labels)) process.stdout.write(`${line}\n`);
      }
    }
    process.stdout.write('\n');
  },
);

/** One line per problem, for a person. Server text is cleaned; an unclassified one still shows. */
function describeErrors(errors: (IngestionFormulaError | null)[] | null | undefined): string[] {
  const lines: string[] = [];
  for (const error of errors ?? []) {
    if (!error) continue;
    if (error.type === 'ParseError' || error.type === 'CheckError') {
      const params = error.type === 'ParseError' ? error.parse : error.check;
      const located = params?.errors ?? [];
      if (located.length === 0) {
        lines.push(text(params?.message) || messages.INGESTION_CEL_ERROR_UNKNOWN(error.type));
      }
      for (const problem of located) {
        const at = problem.location
          ? ` (${messages.INGESTION_CEL_ERROR_AT(problem.location.start_line, problem.location.start_column)})`
          : '';
        lines.push(`${text(problem.message)}${at}`);
      }
    } else if (error.type === 'CycleError') {
      const fields = (error.cycle?.fields ?? []).map((name) => cleanText(name)).join(' → ');
      lines.push(messages.INGESTION_CEL_ERROR_CYCLE(fields));
    } else if (error.type === 'UnsupportedTypeError') {
      lines.push(messages.INGESTION_CEL_ERROR_UNSUPPORTED_TYPE);
    } else {
      lines.push(messages.INGESTION_CEL_ERROR_UNKNOWN(cleanText(error.type)));
    }
  }
  return lines;
}

/**
 * Check formulas against field types, all in one batch because they may refer to each other.
 *
 * Invalid formulas are the expected outcome of the write-and-fix loop, not a failure: the
 * answer is printed and the exit code is 0, reserving a non-zero one for a request that did
 * not go through. `--json` is the server's response with a top-level `valid`, true only when
 * every formula is, added when the response carries results to judge.
 */
export const celValidateCommand = withCommandHandler(
  async (options: FormulaInputOptions): Promise<void> => {
    assertOneStdin(options);
    const fields = await readFields(options);
    const formulas = (await readFormulas(options, true)) as IngestionFormulaMap;

    const response = await step(messages.INGESTION_CEL_VALIDATE_FETCHING, options.json, () =>
      ingestionService.validateFormulas(fields, formulas),
    );

    const results: Record<string, IngestionFormulaResult> | undefined =
      response?.results !== null && typeof response?.results === 'object'
        ? response.results
        : undefined;
    const entries = Object.entries(results ?? {});
    const invalid = entries.filter(([, result]) => result?.is_valid !== true);

    if (options.json) {
      jsonOutput(results === undefined ? response : { valid: invalid.length === 0, ...response });
      return;
    }

    if (entries.length === 0) {
      logInfo(`\n  ${messages.INGESTION_CEL_VALIDATE_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_CEL_VALIDATE_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const [name, result] of entries) {
      if (result?.is_valid === true) {
        const type = text(result.data_type?.type);
        process.stdout.write(
          `  ${color('32', '✓')} ${color('1', cleanText(name))}${type ? `  ${color('90', type)}` : ''}\n`,
        );
        continue;
      }
      process.stdout.write(`  ${color('31', '✗')} ${color('1', cleanText(name))}\n`);
      const lines = describeErrors(result?.errors);
      if (lines.length === 0) lines.push(messages.INGESTION_CEL_ERROR_UNKNOWN('unknown'));
      for (const line of lines) process.stdout.write(`      ${line}\n`);
    }
    process.stdout.write(
      `\n  ${
        invalid.length === 0
          ? messages.INGESTION_CEL_VALIDATE_ALL_VALID(entries.length)
          : messages.INGESTION_CEL_VALIDATE_SOME_INVALID(invalid.length, entries.length)
      }\n\n`,
    );
  },
);

/**
 * For each field, and each valid formula as a field of its own, the attributes of a target
 * object that its type can fill. It replaces checking type compatibility by hand.
 */
export const assignableAttributesCommand = withCommandHandler(
  async (options: FormulaInputOptions & { target?: string }): Promise<void> => {
    const targetId = requireOption(options.target, messages.INGESTION_TARGET_REQUIRED);
    assertOneStdin(options);
    const fields = await readFields(options);
    const formulas = await readFormulas(options, false);

    const assignable = await orNotFound(
      () =>
        step(messages.INGESTION_ASSIGNABLE_FETCHING, options.json, () =>
          ingestionService.getAssignableAttributes(targetId, fields, formulas),
        ),
      () => messages.INGESTION_TARGET_NOT_FOUND(cleanText(targetId)),
    );

    if (options.json) {
      jsonOutput({ assignable_attributes: assignable });
      return;
    }

    const names = Object.keys(assignable);
    if (names.length === 0) {
      logInfo(`\n  ${messages.INGESTION_ASSIGNABLE_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_ASSIGNABLE_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const name of names) {
      const attributes = assignable[name] ?? [];
      process.stdout.write(`  ${color('1', cleanText(name))}\n`);
      if (attributes.length === 0) {
        process.stdout.write(`    ${color('90', messages.INGESTION_ASSIGNABLE_NONE)}\n`);
        continue;
      }
      for (const line of wrapList(
        attributes.map((attribute) => `${text(attribute.key)} (${text(attribute.label)})`),
      )) {
        process.stdout.write(`${line}\n`);
      }
    }
    process.stdout.write('\n');
  },
);
