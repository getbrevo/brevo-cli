import { logInfo } from '../../lib/logger';
import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { buildForm } from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { createSpinner } from '../../lib/ui';
import { collectConfiguration } from './collect';
import { processHeadlessDeps } from './headless';
import { inquirerPrompter, terminalInteractiveDeps } from './prompter';
import { ingestionGate, ingestionService } from './runtime';

type ConnectOptions = {
  connector?: string;
  name?: string;
  field?: string[];
  configFile?: string;
  allowSecretsInFile?: boolean;
  secretsStdin?: boolean;
  json?: boolean;
};

/** Run one API step behind the enabled gate, with a spinner that never outlives it. */
async function step<T>(text: string, json: boolean | undefined, action: () => Promise<T>) {
  const spinner = createSpinner(text, { silent: json });
  try {
    return await ingestionGate.guard(action);
  } finally {
    spinner.stop();
  }
}

export const connectCommand = withCommandHandler(async (options: ConnectOptions): Promise<void> => {
  // Stdin is the pipe, not the keyboard, under --secrets-stdin; --json promises no prompts.
  const interactive = !options.json && process.stdin.isTTY === true && !options.secretsStdin;

  // Options that no prompt can supply are checked first, as every other ingestion command
  // does: a script told its call is malformed should hear that whatever the plan.
  if (!interactive) {
    if (options.connector === undefined) {
      throw new CliError(messages.INGESTION_CONNECT_CONNECTOR_REQUIRED);
    }
    if (!options.name?.trim()) throw new CliError(messages.INGESTION_CONNECT_NAME_REQUIRED);
  }

  // Refuse an organization without ingestion before asking a single question.
  await ingestionGate.ensureEnabled();

  const connectors = await step(messages.INGESTION_CONNECTORS_FETCHING, options.json, () =>
    ingestionService.listConnectors(),
  );

  let connectorId = options.connector;
  if (connectorId === undefined) {
    if (connectors.length === 0) throw new CliError(messages.INGESTION_CONNECTORS_EMPTY);
    connectorId = await inquirerPrompter.select({
      message: messages.INGESTION_CONNECT_PROMPT_CONNECTOR,
      choices: connectors.map((c) => ({ name: c.name, value: c.id })),
    });
  }
  const connector = connectors.find((c) => c.id === connectorId);
  if (!connector) {
    throw new CliError(
      messages.INGESTION_CONNECT_CONNECTOR_UNKNOWN(
        cleanText(connectorId),
        connectors.map((c) => c.id),
      ),
    );
  }

  let name = options.name?.trim();
  if (!name) {
    name = (
      await inquirerPrompter.input({
        message: messages.INGESTION_CONNECT_PROMPT_NAME,
        default: connector.name,
        validate: (input) => input.trim() !== '' || messages.INGESTION_PROMPT_REQUIRED,
      })
    ).trim();
  }

  const spec = await step(messages.INGESTION_CONNECT_FETCHING_SPEC, options.json, () =>
    ingestionService.getConnectorSpec(connector.id),
  );
  const configuration = await collectConfiguration(
    buildForm(spec),
    {
      fields: options.field,
      configFile: options.configFile,
      allowSecretsInFile: options.allowSecretsInFile,
      secretsStdin: options.secretsStdin,
      interactive,
    },
    { headless: processHeadlessDeps(), interactive: terminalInteractiveDeps() },
  );

  // Never create an integration the connector itself could not connect with.
  const tested = await step(messages.INGESTION_CONNECT_TESTING, options.json, () =>
    ingestionService.testConfiguration(connector.id, configuration),
  );
  if (tested.status !== 'succeeded') {
    // The server's message is shown cleaned; the job logs are not shown at all.
    throw new CliError(messages.INGESTION_CONNECT_TEST_FAILED(cleanText(tested.message ?? '')));
  }

  const integrationId = await step(messages.INGESTION_CONNECT_CREATING, options.json, () =>
    ingestionService.createIntegration({
      connector_id: connector.id,
      name,
      configuration,
    }),
  );

  if (options.json) {
    jsonOutput({ integration_id: integrationId, connector_id: connector.id, name });
    return;
  }
  logInfo(`\n  ${messages.INGESTION_CONNECT_SUCCESS(name, integrationId)}\n`);
});
