import { color, logInfo } from '../../lib/logger';
import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { buildForm, redactConfiguration } from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { ApiError, CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { createSpinner } from '../../lib/ui';
import { inquirerPrompter } from './prompter';
import { ingestionGate, ingestionService } from './runtime';
import { confirmDelete } from './shared';

const RULE = '──────────────────────────────────────';

/** Run one API step behind the enabled gate, with a spinner that never outlives it. */
async function step<T>(text: string, json: boolean | undefined, action: () => Promise<T>) {
  const spinner = createSpinner(text, { silent: json });
  try {
    return await ingestionGate.guard(action);
  } finally {
    spinner.stop();
  }
}

/**
 * `list` never shows a configuration — not in the terminal and not in `--json`. A
 * configuration is connector-defined and may hold secrets, and a list has no connector spec
 * to tell it which. `get` is the one place it appears, and only redacted.
 */
export const listIntegrationsCommand = withCommandHandler(
  async (options: { json?: boolean }): Promise<void> => {
    const integrations = await step(messages.INGESTION_LIST_FETCHING, options.json, () =>
      ingestionService.listIntegrations(),
    );

    if (options.json) {
      jsonOutput({
        integrations: integrations.map(({ configuration: _omitted, ...rest }) => rest),
      });
      return;
    }

    if (integrations.length === 0) {
      logInfo(`\n  ${messages.INGESTION_LIST_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_LIST_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const integration of integrations) {
      const id = color('90', `(${cleanText(integration.id)})`);
      process.stdout.write(`  ${color('1', cleanText(integration.name))}  ${id}\n`);
      process.stdout.write(`    Connector: ${cleanText(integration.connector_id)}\n`);
      if (integration.created_at) {
        process.stdout.write(`    Created:   ${color('90', cleanText(integration.created_at))}\n`);
      }
      process.stdout.write('\n');
    }
    process.stdout.write(
      `  ${color('90', messages.INGESTION_LIST_TOTAL(integrations.length))}\n\n`,
    );
  },
);

export const getIntegrationCommand = withCommandHandler(
  async (options: { integration?: string; json?: boolean }): Promise<void> => {
    let id = options.integration;
    if (!id) {
      if (options.json || process.stdin.isTTY !== true) {
        throw new CliError(messages.INGESTION_GET_ID_REQUIRED);
      }
      await ingestionGate.ensureEnabled();
      const all = await step(messages.INGESTION_LIST_FETCHING, options.json, () =>
        ingestionService.listIntegrations(),
      );
      if (all.length === 0) throw new CliError(messages.INGESTION_LIST_EMPTY);
      id = await inquirerPrompter.select({
        message: messages.INGESTION_GET_PROMPT,
        choices: all.map((i) => ({
          name: `${cleanText(i.name)} (${cleanText(i.id)})`,
          value: i.id,
        })),
      });
    }
    const integrationId = id;

    let integration;
    try {
      integration = await step(messages.INGESTION_GET_FETCHING, options.json, () =>
        ingestionService.getIntegration(integrationId),
      );
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 404) {
        throw new CliError(messages.INGESTION_GET_NOT_FOUND(cleanText(integrationId)));
      }
      throw err;
    }

    // The connector's own spec says which fields are secret. Without it nothing can be
    // shown safely, so a failure here fails the command rather than printing unmasked data.
    const spec = await step(messages.INGESTION_GET_FETCHING_SPEC, options.json, () =>
      ingestionService.getConnectorSpec(integration.connector_id),
    );
    const configuration = redactConfiguration(buildForm(spec), integration.configuration ?? {}, {
      maskUnknown: true,
    });

    if (options.json) {
      jsonOutput({ ...integration, configuration });
      return;
    }

    logInfo(`\n  ${messages.INGESTION_GET_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    process.stdout.write(`  Name:        ${color('1', cleanText(integration.name))}\n`);
    process.stdout.write(`  ID:          ${cleanText(integration.id)}\n`);
    process.stdout.write(`  Connector:   ${cleanText(integration.connector_id)}\n`);
    if (integration.created_at) {
      process.stdout.write(`  Created:     ${color('90', cleanText(integration.created_at))}\n`);
    }
    if (integration.updated_at) {
      process.stdout.write(`  Updated:     ${color('90', cleanText(integration.updated_at))}\n`);
    }
    process.stdout.write(`\n  Configuration  ${color('90', messages.INGESTION_GET_CONFIG_NOTE)}\n`);
    for (const line of JSON.stringify(configuration, null, 2).split('\n')) {
      process.stdout.write(`    ${line}\n`);
    }
    process.stdout.write('\n');
  },
);

/**
 * Delete an integration and every source under it. The ID must be given: a picker is a
 * poor way to choose what to destroy.
 */
export const deleteIntegrationCommand = withCommandHandler(
  async (options: { integration?: string; force?: boolean; json?: boolean }): Promise<void> => {
    const id = options.integration?.trim();
    if (!id) throw new CliError(messages.INGESTION_DELETE_ID_REQUIRED);

    // Before the question: an organization without ingestion should not be asked to confirm.
    await ingestionGate.ensureEnabled();
    const go = await confirmDelete(
      `integration ${cleanText(id)}`,
      messages.INGESTION_INTEGRATION_DELETE_CONSEQUENCE,
      options,
    );
    if (!go) return;

    try {
      await step(messages.INGESTION_INTEGRATION_DELETING, options.json, () =>
        ingestionService.deleteIntegration(id),
      );
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 404) {
        throw new CliError(messages.INGESTION_GET_NOT_FOUND(cleanText(id)));
      }
      throw err;
    }

    if (options.json) {
      jsonOutput({ deleted: true, integration_id: id });
      return;
    }
    logInfo(`\n  ${messages.INGESTION_INTEGRATION_DELETED(cleanText(id))}\n`);
  },
);
