import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import { ingestionGate, ingestionService } from './runtime';
import { confirmDelete, orNotFound, requireOption, RULE, step } from './shared';

type SourceOptions = { integration?: string; source?: string; json?: boolean };

export const listSourcesCommand = withCommandHandler(
  async (options: { integration?: string; failures?: boolean; json?: boolean }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );

    const sources = await orNotFound(
      () =>
        step(messages.INGESTION_SOURCES_FETCHING, options.json, () =>
          ingestionService.listSources(integrationId, { withFailureDetails: options.failures }),
        ),
      () => messages.INGESTION_GET_NOT_FOUND(cleanText(integrationId)),
    );

    if (options.json) {
      jsonOutput({ sources });
      return;
    }

    if (sources.length === 0) {
      logInfo(`\n  ${messages.INGESTION_SOURCES_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_SOURCES_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const source of sources) {
      process.stdout.write(
        `  ${color('1', cleanText(source.name))}  ${color('90', `(${cleanText(source.id)})`)}\n`,
      );
      process.stdout.write(
        `    Target:    ${cleanText(source.target_object_domain)}.${cleanText(source.target_object_type)}\n`,
      );
      process.stdout.write(`    Frequency: ${cleanText(source.sync_frequency)}\n`);
      if (source.latest_sync_job_status) {
        const when = source.latest_sync_job_created_at
          ? `  ${color('90', cleanText(source.latest_sync_job_created_at))}`
          : '';
        process.stdout.write(`    Last sync: ${cleanText(source.latest_sync_job_status)}${when}\n`);
      }
      if (source.latest_sync_job_failure_reason) {
        process.stdout.write(
          `    Failure:   ${cleanText(source.latest_sync_job_failure_reason)}\n`,
        );
      }
      process.stdout.write('\n');
    }
    process.stdout.write(`  ${color('90', messages.INGESTION_SOURCES_TOTAL(sources.length))}\n\n`);
  },
);

/**
 * One source and its specification. The specification (mapping, formulas, stream) holds no
 * secret, so it is printed whole; `--json` prints the source exactly as served.
 */
export const getSourceCommand = withCommandHandler(
  async (options: SourceOptions): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const sourceId = requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED);

    const source = await orNotFound(
      () =>
        step(messages.INGESTION_SOURCE_FETCHING, options.json, () =>
          ingestionService.getSource(integrationId, sourceId),
        ),
      () => messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)),
    );

    if (options.json) {
      jsonOutput(source);
      return;
    }

    const spec = source.specification ?? {};
    const text = (key: string): string => cleanText(spec[key]);
    logInfo(`\n  ${messages.INGESTION_SOURCE_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    process.stdout.write(`  Name:        ${color('1', text('name'))}\n`);
    process.stdout.write(`  ID:          ${cleanText(source.id)}\n`);
    process.stdout.write(`  Integration: ${cleanText(source.integration_id)}\n`);
    process.stdout.write(
      `  Target:      ${text('target_object_domain')}.${text('target_object_type')}\n`,
    );
    process.stdout.write(`  Stream:      ${text('stream_name')}\n`);
    process.stdout.write(`  Frequency:   ${text('sync_frequency')}\n`);
    process.stdout.write(`\n  Specification\n`);
    for (const line of JSON.stringify(spec, null, 2).split('\n')) {
      process.stdout.write(`    ${line}\n`);
    }
    process.stdout.write('\n');
  },
);

export const deleteSourceCommand = withCommandHandler(
  async (options: SourceOptions & { force?: boolean }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );
    const sourceId = requireOption(options.source, messages.INGESTION_SOURCE_REQUIRED);

    // Before the question: an organization without ingestion should not be asked to confirm.
    await ingestionGate.ensureEnabled();
    const go = await confirmDelete(
      `source ${cleanText(sourceId)}`,
      messages.INGESTION_SOURCE_DELETE_CONSEQUENCE,
      options,
    );
    if (!go) return;

    await orNotFound(
      () =>
        step(messages.INGESTION_SOURCE_DELETING, options.json, () =>
          ingestionService.deleteSource(integrationId, sourceId),
        ),
      () => messages.INGESTION_SOURCE_NOT_FOUND(cleanText(sourceId)),
    );

    if (options.json) {
      jsonOutput({ deleted: true, integration_id: integrationId, source_id: sourceId });
      return;
    }
    logInfo(`\n  ${messages.INGESTION_SOURCE_DELETED(cleanText(sourceId))}\n`);
  },
);
