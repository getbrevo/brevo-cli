import * as fs from 'node:fs';
import { sanitizeErrorMessage } from '../../api/client';
import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import type { IngestionSyncStatistics } from '../../types';
import { ingestionService } from './runtime';
import { orNotFound, parseLimit, parseSyncId, requireOption, RULE, step } from './shared';

type SyncOptions = { integration?: string; source?: string; sync?: string; json?: boolean };

const STATISTIC_LABELS: [keyof IngestionSyncStatistics, string][] = [
  ['processed_count', 'processed'],
  ['failed_count', 'failed'],
  ['created_count', 'created'],
  ['updated_count', 'updated'],
  ['merged_count', 'merged'],
  ['deleted_count', 'deleted'],
];

/** The counters a sync reported, as one line: `processed 1000 · failed 20 · …`. */
function statisticsLine(statistics: IngestionSyncStatistics | undefined): string {
  return STATISTIC_LABELS.filter(([key]) => typeof statistics?.[key] === 'number')
    .map(([key, label]) => `${label} ${statistics?.[key]}`)
    .join(' · ');
}

/** The IDs every sync command needs, checked before any request is made. */
function ids(options: SyncOptions): { integrationId: string; sourceId: string } {
  return {
    integrationId: requireOption(options.integration, messages.INGESTION_INTEGRATION_REQUIRED),
    sourceId: requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED),
  };
}

export const listSyncsCommand = withCommandHandler(
  async (options: SyncOptions & { limit?: string }): Promise<void> => {
    const { integrationId, sourceId } = ids(options);
    const limit = parseLimit(options.limit);

    const { syncs, hasMore } = await orNotFound(
      () =>
        step(messages.INGESTION_SYNCS_FETCHING, options.json, () =>
          ingestionService.listSyncs(integrationId, sourceId, limit),
        ),
      () => messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)),
    );

    if (options.json) {
      jsonOutput({ syncs, has_more: hasMore });
      return;
    }

    if (syncs.length === 0) {
      logInfo(`\n  ${messages.INGESTION_SYNCS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_SYNCS_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const sync of syncs) {
      process.stdout.write(
        `  ${color('1', String(sync.job_id))}  ${cleanText(sync.status)}  ` +
          `${color('90', `${cleanText(sync.sync_type)}, ${cleanText(sync.trigger_type)}`)}\n`,
      );
      process.stdout.write(
        `    Started: ${cleanText(sync.start_time)}  ${color('90', cleanText(sync.duration))}\n`,
      );
      const line = statisticsLine(sync.statistics);
      if (line) process.stdout.write(`    ${color('90', line)}\n`);
      process.stdout.write('\n');
    }
    process.stdout.write(`  ${color('90', messages.INGESTION_SYNCS_TOTAL(syncs.length))}\n`);
    if (hasMore) process.stdout.write(`  ${color('90', messages.INGESTION_SYNCS_MORE)}\n`);
    process.stdout.write('\n');
  },
);

export const getSyncCommand = withCommandHandler(async (options: SyncOptions): Promise<void> => {
  const { integrationId, sourceId } = ids(options);
  const syncId = parseSyncId(options.sync);

  const sync = await orNotFound(
    () =>
      step(messages.INGESTION_SYNC_FETCHING, options.json, () =>
        ingestionService.getSync(integrationId, sourceId, syncId),
      ),
    () => messages.INGESTION_SYNC_NOT_FOUND(String(syncId)),
  );

  if (options.json) {
    jsonOutput(sync);
    return;
  }

  logInfo(`\n  ${messages.INGESTION_SYNC_HEADER}`);
  process.stdout.write(`  ${color('90', RULE)}\n\n`);
  process.stdout.write(`  Job:       ${color('1', String(sync.job_id))}\n`);
  process.stdout.write(`  Status:    ${cleanText(sync.status)}\n`);
  process.stdout.write(
    `  Type:      ${cleanText(sync.sync_type)}, ${cleanText(sync.trigger_type)}\n`,
  );
  process.stdout.write(`  Started:   ${cleanText(sync.start_time)}\n`);
  process.stdout.write(`  Duration:  ${cleanText(sync.duration)}\n`);
  const line = statisticsLine(sync.statistics);
  if (line) process.stdout.write(`  Counts:    ${line}\n`);
  if (sync.error) {
    process.stdout.write(
      `\n  Error (${cleanText(sync.error.level)}): ${cleanText(sync.error.failure_reason)}\n`,
    );
    if (sync.error.explanation) {
      process.stdout.write(`    ${cleanText(sync.error.explanation)}\n`);
    }
    for (const suggestion of sync.error.suggestions ?? []) {
      process.stdout.write(`    - ${cleanText(suggestion)}\n`);
    }
  }
  process.stdout.write('\n');
});

/**
 * Why records failed, grouped by error type and field.
 *
 * The samples carry the customer's own rows, so the terminal view shows only the error type,
 * the field, how many records were hit and the server's validation message. Record contents
 * are reachable under `--json`, where the caller asked for the data.
 */
export const syncErrorsCommand = withCommandHandler(async (options: SyncOptions): Promise<void> => {
  const { integrationId, sourceId } = ids(options);
  const syncId = parseSyncId(options.sync);

  const items = await orNotFound(
    () =>
      step(messages.INGESTION_SYNC_ERRORS_FETCHING, options.json, () =>
        ingestionService.getSyncErrorSamples(integrationId, sourceId, syncId),
      ),
    () => messages.INGESTION_SYNC_NOT_FOUND(String(syncId)),
  );

  if (options.json) {
    jsonOutput({ items });
    return;
  }

  if (items.length === 0) {
    logInfo(`\n  ${messages.INGESTION_SYNC_ERRORS_EMPTY}\n`);
    return;
  }

  logInfo(`\n  ${messages.INGESTION_SYNC_ERRORS_HEADER}`);
  process.stdout.write(`  ${color('90', RULE)}\n\n`);
  for (const item of items) {
    const field = item.field_name ? cleanText(item.field_name) : '(no field)';
    process.stdout.write(
      `  ${color('1', cleanText(item.error_type))}  ${field}  ${color('90', `${item.affected_count} records`)}\n`,
    );
    const seen = new Set<string>();
    for (const record of item.sample_records ?? []) {
      const message = cleanText(record.error?.message);
      if (message && !seen.has(message) && seen.size < 3) {
        seen.add(message);
        process.stdout.write(`    ${message}\n`);
      }
    }
    process.stdout.write('\n');
  }
  process.stdout.write(`  ${color('90', messages.INGESTION_SYNC_ERRORS_RECORDS_NOTE)}\n\n`);
});

/**
 * The sync's detailed trace log, a CSV.
 *
 * Printed raw to stdout so it can be piped; to a terminal the control sequences are stripped
 * first, since the log holds the customer's own data. `--output` writes a file that only the
 * user can read and refuses to overwrite one. `--json` wraps the text, or reports the file.
 */
export const syncTracesCommand = withCommandHandler(
  async (options: SyncOptions & { output?: string }): Promise<void> => {
    const { integrationId, sourceId } = ids(options);
    const syncId = parseSyncId(options.sync);

    const csv = await orNotFound(
      () =>
        step(messages.INGESTION_SYNC_TRACES_FETCHING, options.json, () =>
          ingestionService.getSyncTraces(integrationId, sourceId, syncId),
        ),
      () => messages.INGESTION_SYNC_NOT_FOUND(String(syncId)),
    );

    if (options.output !== undefined) {
      const bytes = Buffer.byteLength(csv);
      try {
        fs.writeFileSync(options.output, csv, { flag: 'wx', mode: 0o600 });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new CliError(messages.INGESTION_SYNC_TRACES_EXISTS(options.output));
        }
        throw new CliError(messages.INGESTION_SYNC_TRACES_UNWRITABLE(options.output));
      }
      if (options.json) {
        jsonOutput({ output: options.output, bytes });
        return;
      }
      logInfo(`\n  ${messages.INGESTION_SYNC_TRACES_WRITTEN(options.output, bytes)}`);
      logInfo(`  ${color('90', messages.INGESTION_SYNC_TRACES_NOTE)}\n`);
      return;
    }

    if (options.json) {
      jsonOutput({ csv });
      return;
    }
    process.stdout.write(process.stdout.isTTY ? sanitizeErrorMessage(csv) : csv);
  },
);
