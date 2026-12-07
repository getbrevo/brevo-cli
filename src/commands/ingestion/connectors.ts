import { color, logInfo } from '../../lib/logger';
import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { jsonOutput } from '../../lib/json-output';
import { buildForm } from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { createSpinner } from '../../lib/ui';
import { describeFields, exampleConfiguration, type ConnectorField } from './connector-fields';
import { ingestionGate, ingestionService } from './runtime';
import { RULE, requireOption, step } from './shared';

export const listConnectorsCommand = withCommandHandler(
  async (options: { json?: boolean }): Promise<void> => {
    const spinner = createSpinner(messages.INGESTION_CONNECTORS_FETCHING, {
      silent: options.json,
    });
    let connectors;
    try {
      connectors = await ingestionGate.guard(() => ingestionService.listConnectors());
    } finally {
      spinner.stop();
    }

    if (options.json) {
      jsonOutput({ connectors });
      return;
    }

    if (connectors.length === 0) {
      logInfo(`\n  ${messages.INGESTION_CONNECTORS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_CONNECTORS_HEADER}`);
    process.stdout.write(`  ${color('90', '──────────────────────────────────────')}\n\n`);

    for (const connector of connectors) {
      process.stdout.write(
        `  ${color('1', connector.name)}  ${color('90', `(${connector.id})`)}\n`,
      );
      if (connector.documentation_url) {
        process.stdout.write(`    Docs: ${color('90', connector.documentation_url)}\n`);
      }
      process.stdout.write('\n');
    }

    process.stdout.write(
      `  ${color('90', messages.INGESTION_CONNECTORS_TOTAL(connectors.length))}\n\n`,
    );
  },
);

/** One setting as a block: its name and type, then what is worth knowing about it. */
function printField(field: ConnectorField): void {
  const flags = [
    field.required ? 'required' : 'optional',
    ...(field.secret ? ['secret'] : []),
  ].join(', ');
  process.stdout.write(
    `  ${color('1', cleanText(field.path))}  ${field.kind}  ${color('90', flags)}\n`,
  );
  const label = field.help ? `${cleanText(field.label)}: ${field.help}` : cleanText(field.label);
  process.stdout.write(`    ${label}\n`);
  if (field.options) {
    process.stdout.write(
      `    Allowed:  ${field.options.map((o) => cleanText(String(o))).join(', ')}\n`,
    );
  }
  if (field.default !== undefined) {
    process.stdout.write(`    Default:  ${cleanText(JSON.stringify(field.default))}\n`);
  }
  if (field.format) process.stdout.write(`    Format:   ${cleanText(field.format)}\n`);
  if (field.env) process.stdout.write(`    Env var:  ${field.env}\n`);
  if (field.when) {
    const when = Object.entries(field.when)
      .map(([key, value]) => `${cleanText(key)} = ${cleanText(value)}`)
      .join(', ');
    process.stdout.write(`    Applies when: ${when}\n`);
  }
  process.stdout.write('\n');
}

/**
 * The settings a connector takes, so a configuration can be prepared before `connect` is run.
 * Read from the connector's own specification through the form `connect` asks from, so the
 * two cannot disagree.
 */
export const getConnectorCommand = withCommandHandler(
  async (options: { connector?: string; json?: boolean }): Promise<void> => {
    const connectorId = requireOption(
      options.connector,
      messages.INGESTION_CONNECTORS_GET_REQUIRED,
    );

    const connectors = await step(messages.INGESTION_CONNECTORS_FETCHING, options.json, () =>
      ingestionService.listConnectors(),
    );
    const connector = connectors.find((c) => c.id === connectorId);
    if (!connector) {
      throw new CliError(
        messages.INGESTION_CONNECT_CONNECTOR_UNKNOWN(
          cleanText(connectorId),
          connectors.map((c) => c.id),
        ),
      );
    }

    const spec = await step(messages.INGESTION_CONNECT_FETCHING_SPEC, options.json, () =>
      ingestionService.getConnectorSpec(connector.id),
    );
    const model = buildForm(spec);
    const fields = describeFields(model);
    const example = exampleConfiguration(model);

    if (options.json) {
      jsonOutput({
        connector: { id: connector.id, name: connector.name },
        fields,
        example,
        warnings: model.warnings.map((warning) => cleanText(warning)),
      });
      return;
    }

    logInfo(`\n  ${messages.INGESTION_CONNECTORS_GET_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    process.stdout.write(
      `  ${color('1', cleanText(connector.name))}  ${color('90', `(${connector.id})`)}\n\n`,
    );
    process.stdout.write(`  ${color('1', messages.INGESTION_CONNECTORS_GET_SETTINGS)}\n\n`);
    if (fields.length === 0) {
      process.stdout.write(`  ${messages.INGESTION_CONNECTORS_GET_NO_SETTINGS}\n\n`);
    }
    for (const field of fields) printField(field);

    process.stdout.write(`  ${color('1', messages.INGESTION_CONNECTORS_GET_EXAMPLE)}\n`);
    for (const line of JSON.stringify(example, null, 2).split('\n')) {
      process.stdout.write(`    ${line}\n`);
    }
    process.stdout.write('\n');
    for (const warning of model.warnings) {
      process.stdout.write(`  ${color('90', `Note: ${cleanText(warning)}`)}\n`);
    }
    if (model.warnings.length > 0) process.stdout.write('\n');
  },
);
