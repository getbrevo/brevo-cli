/**
 * Command definitions for features that have not shipped.
 *
 * These live in their own module for a build reason, not an organisational one.
 * `definitions.ts` references this array behind `__BREVO_PREVIEW__`, which esbuild folds
 * to `false` in a published build; the array then becomes unreachable and the bundler
 * drops it *along with every handler module only it imports*. Inline in `definitions.ts`
 * the imports would be live references and every gated command would ship, unreachable
 * but present. `scripts/build.mjs` asserts on the output that they really are gone.
 *
 * So: do not import anything from here anywhere else, and do not move these entries
 * into `definitions.ts` "now that they're gated" — the gate is what this separation
 * implements.
 *
 * At GA, move the released entries into `definitions.ts` and delete this file when it
 * empties.
 */
import type { SubcommandGroupDefinition } from '../lib/command-registry';
import { connectCommand } from './ingestion/connect';
import { listConnectorsCommand } from './ingestion/connectors';
import { getIntegrationCommand, listIntegrationsCommand } from './ingestion/integrations';

/**
 * `brevo ingestion` — configure data-ingestion pipelines.
 *
 * `connectors` and `connect` sit at the top because they are what a person starts with;
 * everything about an integration once it exists lives under `integrations`.
 */
export const ingestionCommandGroup: SubcommandGroupDefinition = {
  name: 'ingestion',
  description: 'Configure data ingestion into Brevo',
  commands: [
    {
      name: 'connectors',
      description: 'List the connectors available for data ingestion',
      examples: ['brevo ingestion connectors', 'brevo ingestion connectors --json'],
      options: [{ flags: '--json', description: 'Output as JSON' }],
      handler: (opts) => listConnectorsCommand({ json: Boolean(opts.json) }),
    },
    {
      name: 'connect',
      description: 'Connect a data source: test its configuration, then create the integration',
      examples: [
        'brevo ingestion connect',
        'brevo ingestion connect --connector <id> --name "Orders DB" --field host=db.example.com',
        'printf \'%s\' "$SECRETS_JSON" | brevo ingestion connect --connector <id> --name "Orders DB" --secrets-stdin --json',
      ],
      options: [
        { flags: '--connector <id>', description: 'Connector ID (shows a picker if omitted)' },
        { flags: '--name <name>', description: 'Name for the integration (asked if omitted)' },
        {
          flags: '--field <key=value>',
          description: 'Set a non-secret field; repeat for more (secrets never go here)',
          parser: (value: string, previous: string[] = []) => [...previous, value],
        },
        { flags: '--config-file <path>', description: 'Read non-secret fields from a JSON file' },
        {
          flags: '--allow-secrets-in-file',
          description: 'Permit secrets in --config-file (the file must be private)',
        },
        {
          flags: '--secrets-stdin',
          description: 'Read fields as a JSON object from stdin (use for secrets in scripts)',
        },
        { flags: '--json', description: 'Output as JSON (never prompts)' },
      ],
      handler: (opts) =>
        connectCommand({
          connector: opts.connector as string | undefined,
          name: opts.name as string | undefined,
          field: opts.field as string[] | undefined,
          configFile: opts.configFile as string | undefined,
          allowSecretsInFile: Boolean(opts.allowSecretsInFile),
          secretsStdin: Boolean(opts.secretsStdin),
          json: Boolean(opts.json),
        }),
    },
  ],
  groups: [
    {
      name: 'integrations',
      description: 'Manage your data ingestion integrations',
      commands: [
        {
          name: 'list',
          description: 'List your data ingestion integrations',
          examples: [
            'brevo ingestion integrations list',
            'brevo ingestion integrations list --json',
          ],
          options: [{ flags: '--json', description: 'Output as JSON' }],
          handler: (opts) => listIntegrationsCommand({ json: Boolean(opts.json) }),
        },
        {
          name: 'get',
          description: 'Show an integration and its configuration (secrets are never shown)',
          examples: [
            'brevo ingestion integrations get',
            'brevo ingestion integrations get --id <integration-id>',
            'brevo ingestion integrations get --id <integration-id> --json',
          ],
          options: [
            { flags: '--id <id>', description: 'Integration ID (shows a picker if omitted)' },
            { flags: '--json', description: 'Output as JSON' },
          ],
          handler: (opts) =>
            getIntegrationCommand({ id: opts.id as string | undefined, json: Boolean(opts.json) }),
        },
      ],
    },
  ],
};

/** Top-level groups gated behind an unreleased feature. */
export const previewCommandGroups: SubcommandGroupDefinition[] = [ingestionCommandGroup];
