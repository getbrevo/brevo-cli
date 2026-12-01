import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { buildForm, mergeConfiguration, omitUntouchedSecrets } from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import type { IngestionConfiguration, IngestionIntegration } from '../../types';
import { formatFieldErrors, gatherAnswers, processHeadlessDeps } from './headless';
import { ingestionService } from './runtime';
import { orBusy, orNotFound, requireOption, step } from './shared';

/**
 * Changing an existing integration: `test` a change without saving it, `update` to save it.
 *
 * A change is the integration as it is now with the supplied pieces applied: `--name`, and
 * configuration fields through the same inputs `connect` takes (`--field`, `--config-file`,
 * `--secrets-stdin`, the `BREVO_INGESTION_FIELD_*` variables). Nothing is prompted for; a
 * change is what was given.
 *
 * What the server returns for a secret is not the secret. Its connection test accepts that
 * value and uses the stored secret, but a save that sends it back can store it as the new
 * one, and the integration stops connecting. So the test is sent the configuration as returned,
 * and the save is sent it without the secrets the change leaves alone: an untouched secret is
 * never asked for, never shown, and never leaves the server's own copy, and a secret changes
 * only when a new value is supplied.
 */

interface ChangeOptions {
  integration?: string;
  name?: string;
  field?: string[];
  configFile?: string;
  allowSecretsInFile?: boolean;
  secretsStdin?: boolean;
  json?: boolean;
}

interface Proposal {
  integration: IngestionIntegration;
  /** The name to send: the new one, else the current. */
  name: string;
  /** The current configuration with the change applied. May hold masked secrets. */
  configuration: IngestionConfiguration;
  /** `configuration` without the secrets the change leaves alone: what a save sends. */
  saved: IngestionConfiguration;
  /** Names of what the change touches, never their values. */
  changed: string[];
}

function isObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The dotted paths of the fields a change supplies: names only, so it is safe to print. */
function leafPaths(value: Record<string, unknown>, prefix: string[] = []): string[] {
  return Object.entries(value).flatMap(([key, entry]) =>
    isObj(entry) ? leafPaths(entry, [...prefix, key]) : [[...prefix, key].join('.')],
  );
}

/** Fetch the integration and its connector's spec, and apply the supplied change to it. */
async function propose(options: ChangeOptions): Promise<Proposal> {
  const id = requireOption(options.integration, messages.INGESTION_INTEGRATION_ID_REQUIRED);

  const integration = await orNotFound(
    () =>
      step(messages.INGESTION_UPDATE_FETCHING, options.json, () =>
        ingestionService.getIntegration(id),
      ),
    () => messages.INGESTION_GET_NOT_FOUND(cleanText(id)),
  );
  const spec = await step(messages.INGESTION_UPDATE_SPEC, options.json, () =>
    ingestionService.getConnectorSpec(integration.connector_id),
  );
  const model = buildForm(spec);

  const supplied = await gatherAnswers(
    model,
    {
      fields: options.field,
      configFile: options.configFile,
      allowSecretsInFile: options.allowSecretsInFile,
      secretsStdin: options.secretsStdin,
    },
    processHeadlessDeps(),
  );
  const { configuration, errors } = mergeConfiguration(
    model,
    integration.configuration ?? {},
    supplied,
  );
  if (errors.length > 0) {
    throw new CliError(messages.INGESTION_UPDATE_INVALID(formatFieldErrors(model, errors)));
  }

  const newName = options.name?.trim();
  const changed = [
    ...(newName && newName !== integration.name ? ['name'] : []),
    ...leafPaths(supplied),
  ];
  const saved = omitUntouchedSecrets(model, configuration, supplied);
  return { integration, name: newName || integration.name, configuration, saved, changed };
}

/** Run the connection check on a proposal, and stop with the connector's own message if it fails. */
async function check(
  id: string,
  proposal: Proposal,
  json: boolean | undefined,
  label: string,
  failed: (message: string) => string,
): Promise<void> {
  const tested = await step(label, json, () =>
    ingestionService.testIntegrationUpdate(id, proposal.name, proposal.configuration),
  );
  if (tested.status !== 'succeeded') {
    // The server's message is shown cleaned; the job logs are not shown at all.
    throw new CliError(failed(cleanText(tested.message ?? '')));
  }
}

/**
 * Test the integration's connection, as it is or with a change applied, without saving
 * anything. With no change it tests what is stored: the way to re-check an integration whose
 * streams will not load. A failed connection exits 1 with the connector's message.
 */
export const testIntegrationCommand = withCommandHandler(
  async (options: ChangeOptions): Promise<void> => {
    const proposal = await propose(options);
    const id = proposal.integration.id;
    await check(
      id,
      proposal,
      options.json,
      messages.INGESTION_TEST_TESTING,
      messages.INGESTION_TEST_FAILED,
    );

    const proposed = proposal.changed.length > 0;
    if (options.json) {
      jsonOutput({ status: 'succeeded', integration_id: id, proposed });
      return;
    }
    const name = cleanText(proposal.name);
    logInfo(
      `\n  ${proposed ? messages.INGESTION_TEST_OK_PROPOSED(name) : messages.INGESTION_TEST_OK_CURRENT(name)}\n`,
    );
  },
);

/**
 * Save a change. The new configuration is tested first and nothing is saved unless it
 * connects: a bad host or a mistyped secret would otherwise break an integration that was
 * working, and the integration's sources with it.
 */
export const updateIntegrationCommand = withCommandHandler(
  async (options: ChangeOptions): Promise<void> => {
    const proposal = await propose(options);
    if (proposal.changed.length === 0) throw new CliError(messages.INGESTION_UPDATE_NOTHING);
    const id = proposal.integration.id;

    await check(
      id,
      proposal,
      options.json,
      messages.INGESTION_UPDATE_TESTING,
      messages.INGESTION_UPDATE_TEST_FAILED,
    );

    await orNotFound(
      () =>
        orBusy(
          () =>
            step(messages.INGESTION_UPDATING, options.json, () =>
              ingestionService.updateIntegration(id, proposal.name, proposal.saved),
            ),
          () => messages.INGESTION_UPDATE_BUSY,
        ),
      () => messages.INGESTION_GET_NOT_FOUND(cleanText(id)),
    );

    if (options.json) {
      jsonOutput({
        updated: true,
        integration_id: id,
        name: proposal.name,
        changed: proposal.changed,
      });
      return;
    }
    logInfo(`\n  ${messages.INGESTION_UPDATED(cleanText(proposal.name), cleanText(id))}`);
    logInfo(
      `  ${color('90', messages.INGESTION_UPDATED_CHANGED(proposal.changed.map((path) => cleanText(path))))}\n`,
    );
  },
);
