import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import { ingestionService } from './runtime';
import { orNotFound, requireOption, RULE, step } from './shared';

/** A field's type as the stream reports it, for the terminal view only. */
function fieldType(definition: unknown): string {
  if (definition === null || typeof definition !== 'object') return '';
  const type = (definition as { type?: unknown }).type;
  return typeof type === 'string' ? cleanText(type) : '';
}

/**
 * The tables or file patterns an integration can read, with their fields.
 *
 * `--json` prints the response exactly as served, `fields` included: the formula and mapping
 * steps are built from it, so a prettier shape would only get in their way. An unreachable
 * data source (`succeeded: false`) is an answer to show and fix, not a failed command, in
 * both modes.
 */
export const listStreamsCommand = withCommandHandler(
  async (options: { integration?: string; refresh?: boolean; json?: boolean }): Promise<void> => {
    const integrationId = requireOption(
      options.integration,
      messages.INGESTION_INTEGRATION_REQUIRED,
    );

    const response = await orNotFound(
      () =>
        step(messages.INGESTION_STREAMS_FETCHING, options.json, () =>
          ingestionService.listStreams(integrationId, { refresh: options.refresh }),
        ),
      () => messages.INGESTION_GET_NOT_FOUND(cleanText(integrationId)),
    );

    if (options.json) {
      jsonOutput(response);
      return;
    }

    if (response.succeeded === false) {
      logInfo(`\n  ${messages.INGESTION_STREAMS_UNREACHABLE(cleanText(response.error))}\n`);
      return;
    }

    const streams = response.streams ?? [];
    if (streams.length === 0) {
      logInfo(`\n  ${messages.INGESTION_STREAMS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_STREAMS_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const stream of streams) {
      const namespace = stream.namespace ? color('90', `  (${cleanText(stream.namespace)})`) : '';
      process.stdout.write(`  ${color('1', cleanText(stream.name))}${namespace}\n`);
      if (stream.description) {
        process.stdout.write(`    ${color('90', cleanText(stream.description))}\n`);
      }
      for (const [name, definition] of Object.entries(stream.schema?.fields ?? {})) {
        const type = fieldType(definition);
        process.stdout.write(`    ${cleanText(name)}${type ? `  ${color('90', type)}` : ''}\n`);
      }
      process.stdout.write('\n');
    }
    process.stdout.write(`  ${color('90', messages.INGESTION_STREAMS_TOTAL(streams.length))}\n\n`);
  },
);
