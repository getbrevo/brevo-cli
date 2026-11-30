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
import { messages } from '../lang/en';
import { connectCommand } from './ingestion/connect';
import { getConnectorCommand, listConnectorsCommand } from './ingestion/connectors';
import { assignableAttributesCommand, celConfigCommand, celValidateCommand } from './ingestion/cel';
import { testIntegrationCommand, updateIntegrationCommand } from './ingestion/integration-update';
import {
  deleteIntegrationCommand,
  getIntegrationCommand,
  listIntegrationsCommand,
} from './ingestion/integrations';
import { deleteSourceCommand, getSourceCommand, listSourcesCommand } from './ingestion/sources';
import {
  cancelSourceCommand,
  createSourceCommand,
  syncSourceCommand,
  updateSourceCommand,
} from './ingestion/source-writes';
import { listStreamsCommand } from './ingestion/streams';
import {
  getSyncCommand,
  listSyncsCommand,
  syncErrorsCommand,
  syncTracesCommand,
} from './ingestion/syncs';
import {
  createTargetAttributeCommand,
  listTargetAssociationsCommand,
  listTargetAttributesCommand,
  listTargetsCommand,
} from './ingestion/targets';

const JSON_OPTION = { flags: '--json', description: 'Output as JSON' };
const INTEGRATION_OPTION = {
  flags: '--integration <id>',
  description: 'Integration ID (see `integrations list`)',
};
const SOURCE_OPTION = { flags: '--source <id>', description: 'Source ID (see `sources list`)' };
const SYNC_OPTION = {
  flags: '--sync <id>',
  description: 'Sync job ID, a number (see `syncs list`)',
};
const TARGET_OPTION = {
  flags: '--target <id>',
  description: 'Target object ID, for example contacts.contact (see `targets list`)',
};
const FORCE_OPTION = { flags: '--force', description: 'Skip confirmation (for CI)' };
const SPEC_FILE_OPTION = {
  flags: '--spec-file <path>',
  description: 'JSON file with the source specification (shape below)',
};
const SPEC_STDIN_OPTION = {
  flags: '--spec-stdin',
  description: 'Read the specification JSON from stdin',
};
const CHANGE_OPTIONS = [
  { flags: '--integration <id>', description: 'Integration ID (see `integrations list`)' },
  { flags: '--name <name>', description: 'A new name for the integration' },
  {
    flags: '--field <key=value>',
    description: 'Change a non-secret field; repeat for more (secrets never go here)',
    parser: (value: string, previous: string[] = []) => [...previous, value],
  },
  { flags: '--config-file <path>', description: 'Read the fields to change from a JSON file' },
  {
    flags: '--allow-secrets-in-file',
    description: 'Permit secrets in --config-file (the file must be private)',
  },
  {
    flags: '--secrets-stdin',
    description: 'Read the fields to change as a JSON object from stdin (use for secrets)',
  },
  JSON_OPTION,
];

/** The inputs `integrations test` and `integrations update` share, as their handlers take them. */
const changeInputs = (opts: Record<string, unknown>) => ({
  integration: str(opts.integration),
  name: str(opts.name),
  field: opts.field as string[] | undefined,
  configFile: str(opts.configFile),
  allowSecretsInFile: Boolean(opts.allowSecretsInFile),
  secretsStdin: Boolean(opts.secretsStdin),
  json: Boolean(opts.json),
});

const FIELDS_FILE_OPTION = {
  flags: '--fields-file <path>',
  description:
    'JSON file mapping each field name to its type, for example {"email": {"type": "string"}}',
};
const FIELDS_STDIN_OPTION = {
  flags: '--fields-stdin',
  description: 'Read the fields JSON from stdin',
};
const FORMULAS_FILE_OPTION = {
  flags: '--formulas-file <path>',
  description: 'JSON file mapping each field name to its CEL expression, written as a string',
};
const FORMULAS_STDIN_OPTION = {
  flags: '--formulas-stdin',
  description: 'Read the formulas JSON from stdin (the fields must then come from a file)',
};

/** The string a flag carried, or undefined when it was not given. */
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/**
 * `brevo ingestion` — configure data-ingestion pipelines.
 *
 * `connectors` and `connect` sit at the top because they are what a person starts with;
 * everything about an integration once it exists lives under `integrations`.
 */
export const ingestionCommandGroup: SubcommandGroupDefinition = {
  name: 'ingestion',
  description: 'Configure data ingestion into Brevo',
  notes: [
    messages.INGESTION_HELP_OVERVIEW,
    messages.INGESTION_HELP_WORKFLOW,
    messages.INGESTION_HELP_SCRIPTING,
  ],
  commands: [
    {
      name: 'connect',
      description: 'Connect a data source: test its configuration, then create the integration',
      notes: [messages.INGESTION_HELP_CONNECT, messages.INGESTION_HELP_SECRETS],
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
        JSON_OPTION,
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
    {
      name: 'streams',
      description: 'List the tables or files an integration can read, with their fields',
      examples: [
        'brevo ingestion streams --integration <integration-id>',
        'brevo ingestion streams --integration <integration-id> --refresh --json',
      ],
      options: [
        INTEGRATION_OPTION,
        { flags: '--refresh', description: 'Bypass the cache and read the data source again' },
        JSON_OPTION,
      ],
      handler: (opts) =>
        listStreamsCommand({
          integration: str(opts.integration),
          refresh: Boolean(opts.refresh),
          json: Boolean(opts.json),
        }),
    },
  ],
  groups: [
    {
      name: 'connectors',
      description: 'See the data sources you can connect and the settings each one takes',
      commands: [
        {
          name: 'list',
          description: 'List the connectors available for data ingestion',
          examples: ['brevo ingestion connectors list', 'brevo ingestion connectors list --json'],
          options: [JSON_OPTION],
          handler: (opts) => listConnectorsCommand({ json: Boolean(opts.json) }),
        },
        {
          name: 'get',
          description: "Show the settings a connector's configuration takes",
          notes: [messages.INGESTION_HELP_CONNECTORS_GET],
          examples: [
            'brevo ingestion connectors get --connector <connector-id>',
            'brevo ingestion connectors get --connector <connector-id> --json',
          ],
          options: [
            {
              flags: '--connector <id>',
              description: 'Connector ID (see `connectors list`)',
            },
            JSON_OPTION,
          ],
          handler: (opts) =>
            getConnectorCommand({
              connector: str(opts.connector),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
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
          options: [JSON_OPTION],
          handler: (opts) => listIntegrationsCommand({ json: Boolean(opts.json) }),
        },
        {
          name: 'get',
          description: 'Show an integration and its configuration (secrets are never shown)',
          examples: [
            'brevo ingestion integrations get',
            'brevo ingestion integrations get --integration <integration-id>',
            'brevo ingestion integrations get --integration <integration-id> --json',
          ],
          options: [
            {
              flags: '--integration <id>',
              description: 'Integration ID (see `integrations list`; a picker if omitted)',
            },
            JSON_OPTION,
          ],
          handler: (opts) =>
            getIntegrationCommand({
              integration: opts.integration as string | undefined,
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'test',
          description:
            "Test an integration's connection, as stored or with a change applied (saves nothing)",
          examples: [
            'brevo ingestion integrations test --integration <integration-id>',
            'brevo ingestion integrations test --integration <integration-id> --field host=db.example.com',
          ],
          notes: [messages.INGESTION_HELP_TEST, messages.INGESTION_HELP_SECRETS],
          options: CHANGE_OPTIONS,
          handler: (opts) => testIntegrationCommand(changeInputs(opts)),
        },
        {
          name: 'update',
          description:
            'Change an integration: its name and the configuration fields you give (tested first)',
          examples: [
            'brevo ingestion integrations update --integration <integration-id> --name "Orders DB (prod)"',
            'brevo ingestion integrations update --integration <integration-id> --field host=db.example.com',
            'printf \'%s\' "$SECRETS_JSON" | brevo ingestion integrations update --integration <integration-id> --secrets-stdin --json',
          ],
          notes: [messages.INGESTION_HELP_UPDATE, messages.INGESTION_HELP_SECRETS],
          options: CHANGE_OPTIONS,
          handler: (opts) => updateIntegrationCommand(changeInputs(opts)),
        },
        {
          name: 'delete',
          description: 'Delete an integration and every source under it',
          notes: [messages.INGESTION_HELP_DELETE_INTEGRATION],
          examples: [
            'brevo ingestion integrations delete --integration <integration-id>',
            'brevo ingestion integrations delete --integration <integration-id> --force --json',
          ],
          options: [
            {
              flags: '--integration <id>',
              description: 'Integration ID (see `integrations list`)',
            },
            FORCE_OPTION,
            JSON_OPTION,
          ],
          handler: (opts) =>
            deleteIntegrationCommand({
              integration: str(opts.integration),
              force: Boolean(opts.force),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
    {
      name: 'targets',
      description: 'Explore the Brevo objects a source can feed',
      commands: [
        {
          name: 'list',
          description: 'List the target objects (contacts, companies, deals, ...)',
          examples: ['brevo ingestion targets list', 'brevo ingestion targets list --json'],
          options: [JSON_OPTION],
          handler: (opts) => listTargetsCommand({ json: Boolean(opts.json) }),
        },
      ],
      groups: [
        {
          name: 'attributes',
          description: "A target object's attributes",
          commands: [
            {
              name: 'list',
              description: 'List the attributes of a target object and which ones are required',
              examples: ['brevo ingestion targets attributes list --target contacts.contact'],
              options: [TARGET_OPTION, JSON_OPTION],
              handler: (opts) =>
                listTargetAttributesCommand({ target: str(opts.target), json: Boolean(opts.json) }),
            },
            {
              name: 'create',
              description: 'Create a custom attribute on a target object (permanent)',
              notes: [messages.INGESTION_HELP_ATTRIBUTE_TYPE],
              examples: [
                'brevo ingestion targets attributes create --target contacts.contact --label "Customer tier" --spec-file type.json',
                'echo \'{"type": "text"}\' | brevo ingestion targets attributes create --target contacts.contact --label "Customer tier" --spec-stdin --json',
              ],
              options: [
                TARGET_OPTION,
                {
                  flags: '--label <text>',
                  description: 'The name people will see for the attribute',
                },
                {
                  flags: '--spec-file <path>',
                  description: 'JSON file with the attribute type (shape below)',
                },
                {
                  flags: '--spec-stdin',
                  description: 'Read the attribute type JSON from stdin',
                },
                JSON_OPTION,
              ],
              handler: (opts) =>
                createTargetAttributeCommand({
                  target: str(opts.target),
                  label: str(opts.label),
                  specFile: str(opts.specFile),
                  specStdin: Boolean(opts.specStdin),
                  json: Boolean(opts.json),
                }),
            },
            {
              name: 'assignable',
              description: 'Show which attributes each field, and each valid formula, can fill',
              notes: [messages.INGESTION_HELP_CEL_FIELDS, messages.INGESTION_HELP_CEL_FORMULAS],
              examples: [
                'brevo ingestion targets attributes assignable --target contacts.contact --fields-file fields.json',
                'brevo ingestion targets attributes assignable --target contacts.contact --fields-file fields.json --formulas-file formulas.json --json',
              ],
              options: [
                TARGET_OPTION,
                FIELDS_FILE_OPTION,
                FIELDS_STDIN_OPTION,
                FORMULAS_FILE_OPTION,
                FORMULAS_STDIN_OPTION,
                JSON_OPTION,
              ],
              handler: (opts) =>
                assignableAttributesCommand({
                  target: str(opts.target),
                  fieldsFile: str(opts.fieldsFile),
                  fieldsStdin: Boolean(opts.fieldsStdin),
                  formulasFile: str(opts.formulasFile),
                  formulasStdin: Boolean(opts.formulasStdin),
                  json: Boolean(opts.json),
                }),
            },
          ],
        },
        {
          name: 'associations',
          description: "A target object's associations to other objects",
          commands: [
            {
              name: 'list',
              description: 'List the objects a target can be linked to, and how to match them',
              examples: ['brevo ingestion targets associations list --target contacts.contact'],
              options: [TARGET_OPTION, JSON_OPTION],
              handler: (opts) =>
                listTargetAssociationsCommand({
                  target: str(opts.target),
                  json: Boolean(opts.json),
                }),
            },
          ],
        },
      ],
    },
    {
      name: 'cel',
      description: 'Write and check the CEL formulas that compute fields',
      commands: [
        {
          name: 'config',
          description: 'List the CEL variables, functions and operators available for some fields',
          notes: [messages.INGESTION_HELP_CEL_FIELDS],
          examples: [
            'brevo ingestion cel config --fields-file fields.json',
            'cat fields.json | brevo ingestion cel config --fields-stdin --json',
          ],
          options: [FIELDS_FILE_OPTION, FIELDS_STDIN_OPTION, JSON_OPTION],
          handler: (opts) =>
            celConfigCommand({
              fieldsFile: str(opts.fieldsFile),
              fieldsStdin: Boolean(opts.fieldsStdin),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'validate',
          description: 'Check formulas against field types, all at once (invalid ones exit 0)',
          notes: [messages.INGESTION_HELP_CEL_FIELDS, messages.INGESTION_HELP_CEL_FORMULAS],
          examples: [
            'brevo ingestion cel validate --fields-file fields.json --formulas-file formulas.json',
            'cat formulas.json | brevo ingestion cel validate --fields-file fields.json --formulas-stdin --json',
          ],
          options: [
            FIELDS_FILE_OPTION,
            FIELDS_STDIN_OPTION,
            FORMULAS_FILE_OPTION,
            FORMULAS_STDIN_OPTION,
            JSON_OPTION,
          ],
          handler: (opts) =>
            celValidateCommand({
              fieldsFile: str(opts.fieldsFile),
              fieldsStdin: Boolean(opts.fieldsStdin),
              formulasFile: str(opts.formulasFile),
              formulasStdin: Boolean(opts.formulasStdin),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
    {
      name: 'sources',
      description: "Create, inspect and run an integration's sources",
      commands: [
        {
          name: 'list',
          description: 'List the sources of an integration',
          examples: [
            'brevo ingestion sources list --integration <integration-id>',
            'brevo ingestion sources list --integration <integration-id> --failures --json',
          ],
          options: [
            INTEGRATION_OPTION,
            { flags: '--failures', description: 'Explain failed syncs (slower)' },
            JSON_OPTION,
          ],
          handler: (opts) =>
            listSourcesCommand({
              integration: str(opts.integration),
              failures: Boolean(opts.failures),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'get',
          description: 'Show a source and its specification',
          examples: [
            'brevo ingestion sources get --integration <integration-id> --source <source-id>',
          ],
          options: [INTEGRATION_OPTION, SOURCE_OPTION, JSON_OPTION],
          handler: (opts) =>
            getSourceCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'create',
          description: 'Create a source from a specification (a stream mapped to a target object)',
          notes: [
            messages.INGESTION_HELP_SPEC,
            messages.INGESTION_HELP_MAPPING,
            messages.INGESTION_HELP_SPEC_EXAMPLE,
          ],
          examples: [
            'brevo ingestion sources create --integration <integration-id> --spec-file source.json',
            'cat source.json | brevo ingestion sources create --integration <integration-id> --spec-stdin --json',
          ],
          options: [INTEGRATION_OPTION, SPEC_FILE_OPTION, SPEC_STDIN_OPTION, JSON_OPTION],
          handler: (opts) =>
            createSourceCommand({
              integration: str(opts.integration),
              specFile: str(opts.specFile),
              specStdin: Boolean(opts.specStdin),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'update',
          description: "Replace a source's whole specification",
          notes: [
            messages.INGESTION_HELP_SOURCE_UPDATE,
            messages.INGESTION_HELP_SPEC,
            messages.INGESTION_HELP_MAPPING,
          ],
          examples: [
            'brevo ingestion sources update --integration <integration-id> --source <source-id> --spec-file source.json',
          ],
          options: [
            INTEGRATION_OPTION,
            SOURCE_OPTION,
            SPEC_FILE_OPTION,
            SPEC_STDIN_OPTION,
            JSON_OPTION,
          ],
          handler: (opts) =>
            updateSourceCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              specFile: str(opts.specFile),
              specStdin: Boolean(opts.specStdin),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'sync',
          description: 'Start a run of a source (a first one can take hours)',
          notes: [messages.INGESTION_HELP_SOURCE_SYNC],
          examples: [
            'brevo ingestion sources sync --integration <integration-id> --source <source-id>',
            'brevo ingestion sources sync --integration <integration-id> --source <source-id> --type refresh --json',
          ],
          options: [
            INTEGRATION_OPTION,
            SOURCE_OPTION,
            {
              flags: '--type <type>',
              description:
                'sync (default) reads what changed; refresh resets the sync state and reads everything again',
            },
            JSON_OPTION,
          ],
          handler: (opts) =>
            syncSourceCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              type: str(opts.type),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'cancel',
          description: "Cancel a source's running sync (nothing running exits 0)",
          examples: [
            'brevo ingestion sources cancel --integration <integration-id> --source <source-id>',
          ],
          options: [INTEGRATION_OPTION, SOURCE_OPTION, JSON_OPTION],
          handler: (opts) =>
            cancelSourceCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'delete',
          description: 'Delete a source and stop any sync running on it',
          examples: [
            'brevo ingestion sources delete --integration <integration-id> --source <source-id>',
            'brevo ingestion sources delete --integration <integration-id> --source <source-id> --force --json',
          ],
          options: [INTEGRATION_OPTION, SOURCE_OPTION, FORCE_OPTION, JSON_OPTION],
          handler: (opts) =>
            deleteSourceCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              force: Boolean(opts.force),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
    {
      name: 'syncs',
      description: "Inspect a source's sync runs",
      commands: [
        {
          name: 'list',
          description: 'List the most recent syncs of a source',
          examples: [
            'brevo ingestion syncs list --integration <integration-id> --source <source-id>',
            'brevo ingestion syncs list --integration <integration-id> --source <source-id> --limit 100 --json',
          ],
          options: [
            INTEGRATION_OPTION,
            SOURCE_OPTION,
            {
              flags: '--limit <n>',
              description: 'How many syncs to list (default 20, at most 1000)',
            },
            JSON_OPTION,
          ],
          handler: (opts) =>
            listSyncsCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              limit: str(opts.limit),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'get',
          description: "Show a sync's status and statistics",
          examples: [
            'brevo ingestion syncs get --integration <integration-id> --source <source-id> --sync <job-id>',
          ],
          options: [INTEGRATION_OPTION, SOURCE_OPTION, SYNC_OPTION, JSON_OPTION],
          handler: (opts) =>
            getSyncCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              sync: str(opts.sync),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'errors',
          description: "Show why a sync's records failed (record contents only under --json)",
          examples: [
            'brevo ingestion syncs errors --integration <integration-id> --source <source-id> --sync <job-id>',
          ],
          options: [INTEGRATION_OPTION, SOURCE_OPTION, SYNC_OPTION, JSON_OPTION],
          handler: (opts) =>
            syncErrorsCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              sync: str(opts.sync),
              json: Boolean(opts.json),
            }),
        },
        {
          name: 'traces',
          description: "Download a sync's detailed trace log (CSV)",
          notes: [messages.INGESTION_HELP_TRACES],
          examples: [
            'brevo ingestion syncs traces --integration <integration-id> --source <source-id> --sync <job-id> --output traces.csv',
          ],
          options: [
            INTEGRATION_OPTION,
            SOURCE_OPTION,
            SYNC_OPTION,
            {
              flags: '--output <path>',
              description: 'Write the CSV to a new file (default: stdout)',
            },
            JSON_OPTION,
          ],
          handler: (opts) =>
            syncTracesCommand({
              integration: str(opts.integration),
              source: str(opts.source),
              sync: str(opts.sync),
              output: str(opts.output),
              json: Boolean(opts.json),
            }),
        },
      ],
    },
  ],
};

/** Top-level groups gated behind an unreleased feature. */
export const previewCommandGroups: SubcommandGroupDefinition[] = [ingestionCommandGroup];
