import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { ApiError, CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import type { IngestionSourceSpec, IngestionSyncType } from '../../types';
import { processJsonInputDeps, readJsonInput, type JsonInputFlags } from './json-input';
import { ingestionService } from './runtime';
import { orBusy, orInvalid, orNotFound, requireOption, step } from './shared';

/**
 * The commands that change sources: create, update, run, cancel.
 *
 * A source specification travels as a JSON file or from stdin and is passed through as given,
 * `mapping` included: the server accepts two formats of it and validates every entry against
 * the stream and the target object, so the CLI checks only that the required top-level keys
 * are there and that `sync_frequency` is one the API knows. The server's own reasons are
 * shown when it refuses a specification.
 */

const SPEC_FLAGS: JsonInputFlags = { file: '--spec-file', stdin: '--spec-stdin' };

const REQUIRED_KEYS = [
  'name',
  'target_object_type',
  'target_object_domain',
  'stream_name',
  'stream_field_names',
  'sync_frequency',
  'mapping',
] as const;
const SYNC_FREQUENCIES = ['manually', 'hourly', 'daily'];
const SYNC_TYPES: IngestionSyncType[] = ['sync', 'refresh'];

interface SpecOptions {
  integration?: string;
  specFile?: string;
  specStdin?: boolean;
  json?: boolean;
}

/**
 * What is wrong with a specification before it is worth sending: required keys, the frequency,
 * and that `stream_field_names` lists something. The server refuses an empty list with only
 * "empty stream fields", so it is said here, with what to do about it. Which names it holds is
 * the server's to judge, as the mapping's contents are.
 */
export function sourceSpecProblems(spec: Record<string, unknown>): string[] {
  const problems: string[] = REQUIRED_KEYS.filter(
    (key) => spec[key] === undefined || spec[key] === null,
  ).map((key) => messages.INGESTION_SOURCE_SPEC_MISSING_KEY(key));
  const fieldNames = spec.stream_field_names;
  if (
    fieldNames !== undefined &&
    fieldNames !== null &&
    !(Array.isArray(fieldNames) && fieldNames.length > 0)
  ) {
    problems.push(messages.INGESTION_SOURCE_SPEC_BAD_FIELD_NAMES);
  }
  const frequency = spec.sync_frequency;
  if (
    frequency !== undefined &&
    frequency !== null &&
    !SYNC_FREQUENCIES.includes(String(frequency))
  ) {
    problems.push(
      messages.INGESTION_SOURCE_SPEC_BAD_FREQUENCY(cleanText(String(frequency)), SYNC_FREQUENCIES),
    );
  }
  return problems;
}

async function readSourceSpec(options: SpecOptions): Promise<IngestionSourceSpec> {
  const spec = await readJsonInput(
    { file: options.specFile, stdin: options.specStdin },
    SPEC_FLAGS,
    processJsonInputDeps(SPEC_FLAGS),
  );
  const problems = sourceSpecProblems(spec);
  if (problems.length > 0) throw new CliError(messages.INGESTION_SOURCE_SPEC_PROBLEMS(problems));
  return spec;
}

export const createSourceCommand = withCommandHandler(
  async (options: SpecOptions): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const spec = await readSourceSpec(options);

    const sourceId = await orNotFound(
      () =>
        orInvalid(
          () =>
            step(messages.INGESTION_SOURCE_CREATING, options.json, () =>
              ingestionService.createSource(integrationId, spec),
            ),
          'source specification',
        ),
      () => messages.INGESTION_GET_NOT_FOUND(cleanText(integrationId)),
    );

    if (options.json) {
      jsonOutput({ source_id: sourceId, integration_id: integrationId, name: spec.name });
      return;
    }
    logInfo(`\n  ${messages.INGESTION_SOURCE_CREATED(cleanText(spec.name), cleanText(sourceId))}`);
    logInfo(
      `  ${color('90', messages.INGESTION_SOURCE_CREATED_NEXT(cleanText(integrationId), cleanText(sourceId)))}\n`,
    );
  },
);

/**
 * Replace a source's whole specification. It is a replacement, not a patch: start from
 * `sources get --json` and send back the `specification` with the change made.
 */
export const updateSourceCommand = withCommandHandler(
  async (options: SpecOptions & { source?: string }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const sourceId = requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED);
    const spec = await readSourceSpec(options);

    await orNotFound(
      () =>
        orBusy(
          () =>
            orInvalid(
              () =>
                step(messages.INGESTION_SOURCE_UPDATING, options.json, () =>
                  ingestionService.updateSource(integrationId, sourceId, spec),
                ),
              'source specification',
            ),
          () => messages.INGESTION_CHANGE_IN_PROGRESS,
        ),
      () => messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)),
    );

    if (options.json) {
      jsonOutput({ updated: true, integration_id: integrationId, source_id: sourceId });
      return;
    }
    logInfo(`\n  ${messages.INGESTION_SOURCE_UPDATED(cleanText(sourceId))}\n`);
  },
);

/**
 * Start a run of a source.
 *
 * The server only queues it, so the answer is a status and no job ID: the job does not exist
 * yet. `syncs list` is how to find and follow it.
 */
export const syncSourceCommand = withCommandHandler(
  async (options: {
    integration?: string;
    source?: string;
    type?: string;
    json?: boolean;
  }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const sourceId = requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED);
    const type = (options.type ?? 'sync') as IngestionSyncType;
    if (!SYNC_TYPES.includes(type)) {
      throw new CliError(messages.INGESTION_SYNC_TYPE_INVALID(cleanText(options.type)));
    }

    const response = await orNotFound(
      () =>
        orBusy(
          () =>
            step(messages.INGESTION_SOURCE_SYNCING, options.json, () =>
              ingestionService.runSource(integrationId, sourceId, type),
            ),
          () => messages.INGESTION_SOURCE_SYNC_RUNNING(cleanText(sourceId)),
        ),
      () => messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)),
    );

    if (options.json) {
      jsonOutput({
        execution_status: response.execution_status,
        sync_type: type,
        integration_id: integrationId,
        source_id: sourceId,
      });
      return;
    }
    logInfo(
      `\n  ${messages.INGESTION_SOURCE_SYNC_QUEUED(type, cleanText(response.execution_status))}`,
    );
    logInfo(
      `  ${color('90', messages.INGESTION_SOURCE_SYNC_FOLLOW(cleanText(integrationId), cleanText(sourceId)))}\n`,
    );
  },
);

/**
 * Cancel the running sync of a source.
 *
 * Nothing to cancel is an answer, not a failure: it exits 0 with `cancelled: false` and says
 * why. The two cases are told apart by the API's stable code and by the status it puts in the
 * body, not by its wording: a 404 with `not_found_error` means no run exists, a 404 with
 * anything else means the source does not.
 */
export const cancelSourceCommand = withCommandHandler(
  async (options: { integration?: string; source?: string; json?: boolean }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const sourceId = requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED);

    let outcome: { cancelled: boolean; status?: string; reason?: string };
    try {
      const response = await step(messages.INGESTION_SOURCE_CANCELLING, options.json, () =>
        ingestionService.cancelSource(integrationId, sourceId),
      );
      outcome = { cancelled: true, status: response.execution_status };
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.statusCode === 404 &&
        err.body?.error === 'not_found_error'
      ) {
        outcome = { cancelled: false, reason: 'no_execution' };
      } else if (err instanceof ApiError && err.statusCode === 404) {
        throw new CliError(messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)));
      } else if (
        err instanceof ApiError &&
        err.statusCode === 409 &&
        typeof err.body?.execution_status === 'string'
      ) {
        outcome = {
          cancelled: false,
          status: err.body.execution_status,
          reason: 'already_finished',
        };
      } else {
        throw err;
      }
    }

    if (options.json) {
      jsonOutput({
        cancelled: outcome.cancelled,
        ...(outcome.status !== undefined && { execution_status: outcome.status }),
        ...(outcome.reason !== undefined && { reason: outcome.reason }),
        integration_id: integrationId,
        source_id: sourceId,
      });
      return;
    }
    const status = cleanText(outcome.status);
    const line = outcome.cancelled
      ? messages.INGESTION_SOURCE_CANCELLED(status)
      : outcome.reason === 'already_finished'
        ? messages.INGESTION_SOURCE_CANCEL_FINISHED(status)
        : messages.INGESTION_SOURCE_CANCEL_NOTHING;
    logInfo(`\n  ${line}\n`);
  },
);
