/**
 * User-facing strings for features that have not shipped.
 *
 * Split out of `en.ts` because `messages` is a single object literal, and esbuild cannot
 * prune properties from one — with these inline, every string for `brevo ingestion`
 * would ship in the published bundle even though no surviving code referenced it. As a
 * separate module spread in behind `__BREVO_PREVIEW__`, the object becomes unreachable
 * and the bundler drops it. See `lib/preview.ts`.
 *
 * `en.ts` types the spread as `typeof previewMessages` even when it is empty, so every
 * call site stays type-safe. That is a deliberate lie about the runtime shape, and a
 * safe one: the only code reading these keys lives in the modules eliminated alongside
 * them. `scripts/build.mjs`'s `orphanedPreviewMessageKeys` fails the build if a live
 * reader is ever left holding a key defined here.
 *
 * At GA, move the released strings back into `en.ts` and delete this file when it empties.
 */

export const previewMessages = {
  // The organization's plan does not include ingestion. Deliberately carries no URL: the
  // right destination is a product decision, not something to guess at here.
  INGESTION_NOT_ENABLED:
    "Data ingestion isn't available on your current Brevo plan.\n\n" +
    '  Do this:   upgrade your Brevo subscription to use data ingestion, then run this command again.',

  // --- brevo ingestion connectors ------------------------------------------------------
  INGESTION_CONNECTORS_FETCHING: 'Fetching connectors...',
  INGESTION_CONNECTORS_HEADER: 'Available connectors',
  INGESTION_CONNECTORS_EMPTY: 'No connectors are available.',
  INGESTION_CONNECTORS_TOTAL: (count: number): string =>
    `${count} connector${count === 1 ? '' : 's'}`,

  // --- brevo ingestion connect ---------------------------------------------------------
  INGESTION_CONNECT_PROMPT_CONNECTOR: 'Which connector do you want to connect?',
  INGESTION_CONNECT_PROMPT_NAME: 'Name this integration',
  INGESTION_CONNECT_FETCHING_SPEC: 'Loading the connector configuration...',
  INGESTION_CONNECT_TESTING: 'Testing the connection...',
  INGESTION_CONNECT_CREATING: 'Creating the integration...',

  INGESTION_CONNECT_CONNECTOR_REQUIRED:
    '--connector is required when there is no terminal to ask in.\n\n' +
    '  Do this:   run brevo ingestion connectors to list connector IDs, then pass one with --connector <id>.',

  INGESTION_CONNECT_CONNECTOR_UNKNOWN: (id: string, valid: string[]): string =>
    `No connector has the ID "${id}". Available connectors: ${valid.join(', ') || '(none)'}.`,

  INGESTION_CONNECT_NAME_REQUIRED:
    '--name is required when there is no terminal to ask in.\n\n' +
    '  Do this:   pass a name for the integration with --name <name>.',

  INGESTION_CONNECT_TEST_FAILED: (reason: string): string =>
    `The connector could not connect with this configuration, so no integration was created.${reason ? `\n\n  Reason:    ${reason}` : ''}`,

  INGESTION_CONNECT_SUCCESS: (name: string, id: string): string =>
    `Connected "${name}" (integration ${id}).`,

  // --- brevo ingestion integrations list / get -----------------------------------------
  INGESTION_LIST_FETCHING: 'Fetching integrations...',
  INGESTION_LIST_HEADER: 'Integrations',
  INGESTION_LIST_EMPTY:
    'No integrations yet.\n\n  Do this:   run brevo ingestion connect to create one.',
  INGESTION_LIST_TOTAL: (count: number): string => `${count} integration${count === 1 ? '' : 's'}`,
  INGESTION_GET_HEADER: 'Integration',
  INGESTION_GET_FETCHING: 'Fetching the integration...',
  INGESTION_GET_PROMPT: 'Which integration?',
  INGESTION_GET_ID_REQUIRED:
    '--id is required when there is no terminal to ask in.\n\n' +
    '  Do this:   run brevo ingestion integrations list to see integration IDs, then pass one with --id <id>.',
  INGESTION_GET_NOT_FOUND: (id: string): string =>
    `No integration has the ID "${id}".\n\n  Do this:   run brevo ingestion integrations list to see your integrations.`,
  INGESTION_GET_CONFIG_NOTE: 'Secret values are never shown.',

  // --- Collecting a connector configuration without prompts ---------------------------
  // None of these ever contains a value the user supplied: only field names, env var names
  // and file paths. A secret that reaches an error message has reached a log.

  INGESTION_FIELD_FLAG_FORMAT:
    '--field expects key=value (for example --field host=db.example.com).',

  INGESTION_FIELD_UNKNOWN: (key: string, valid: string[]): string =>
    `--field ${key}: this connector has no such field. Fields you can set: ${valid.join(', ') || '(none)'}.`,

  INGESTION_FIELD_AMBIGUOUS: (key: string): string =>
    `--field ${key}: more than one field of this connector has that name; set it with --config-file or --secrets-stdin instead.`,

  INGESTION_SECRET_ON_FLAG: (key: string, envVar: string): string =>
    `--field ${key}: this field is a secret, and a value on the command line ends up in shell history and process listings.\n` +
    `    Set it in the environment instead (${envVar}) or pipe it with --secrets-stdin.\n` +
    `    If you already ran a command with that value, treat the value as exposed.`,

  INGESTION_FORBIDDEN_KEY: (key: string): string =>
    `The connector specification uses a field name that cannot be set safely (${key}).`,

  INGESTION_INPUT_NOT_JSON: (source: string): string =>
    `${source} is not valid JSON. (The parser's own message is not shown: it can quote the input, which may hold secrets.)`,

  INGESTION_INPUT_NOT_OBJECT: (source: string): string =>
    `${source} must be a JSON object whose keys are the connector's fields.`,

  INGESTION_STDIN_IS_TTY:
    '--secrets-stdin reads JSON from a pipe, but stdin is a terminal.\n\n' +
    '  Do this:   pipe the secrets in, for example  printf \'%s\' "$SECRETS_JSON" | brevo ingestion connect --secrets-stdin ...',

  INGESTION_STDIN_TOO_LARGE: (maxBytes: number, source = '--secrets-stdin'): string =>
    `${source} received more than ${maxBytes} bytes; the input is far smaller than that.`,

  INGESTION_FILE_UNREADABLE: (path: string): string => `Cannot read ${path}.`,

  // --- structured input: one JSON object, from a file or from stdin ---------------------
  // Unlike the connector configuration above, these payloads (a source specification, a
  // formula set) carry no secrets, so the parser's own message is shown: it says where.
  INGESTION_PAYLOAD_REQUIRED: (file: string, stdin: string): string =>
    `A JSON input is required.\n\n  Do this:   pass it with ${file} <path>, or pipe it in with ${stdin}.`,

  INGESTION_PAYLOAD_CONFLICT: (file: string, stdin: string): string =>
    `${file} and ${stdin} cannot be used together.\n\n  Do this:   pass only one of them.`,

  INGESTION_PAYLOAD_NOT_JSON: (source: string, detail: string): string =>
    `${source} is not valid JSON: ${detail}`,

  INGESTION_PAYLOAD_NOT_OBJECT: (source: string): string => `${source} must be a JSON object.`,

  INGESTION_PAYLOAD_STDIN_IS_TTY: (flag: string): string =>
    `${flag} reads JSON from a pipe, but stdin is a terminal.\n\n` +
    `  Do this:   pipe the JSON in, for example  cat input.json | brevo ingestion ... ${flag}`,

  INGESTION_FILE_HAS_SECRETS: (fields: string[]): string =>
    `--config-file holds secret fields (${fields.join(', ')}), and a file of secrets is easy to leave behind.\n\n` +
    '  Do this:   remove them from the file and provide them through their environment variables or --secrets-stdin.\n' +
    '             If you really want them in the file, add --allow-secrets-in-file (the file must then be readable only by you).',

  INGESTION_FILE_TOO_OPEN: (path: string, mode: string): string =>
    `${path} is readable by other users (mode ${mode}) and --allow-secrets-in-file is set.\n\n` +
    `  Do this:   chmod 600 ${path}`,

  INGESTION_INPUT_PROBLEMS: (lines: string[]): string =>
    `Could not read the connector configuration:\n${lines.map((line) => `  - ${line}`).join('\n')}`,

  INGESTION_CONFIG_INVALID: (lines: string[], canPrompt: boolean): string =>
    `The connector configuration is not valid:\n${lines.map((line) => `  - ${line}`).join('\n')}` +
    (canPrompt
      ? ''
      : '\n\n  Do this:   supply the missing fields with --field, --config-file, --secrets-stdin or the environment, or run this in a terminal to be prompted.'),

  INGESTION_SECRET_HINT: (envVar: string): string => `secret: set ${envVar} or use --secrets-stdin`,

  // --- Prompting ------------------------------------------------------------------------
  INGESTION_PROMPT_OPTIONAL: (labels: string): string => `Set optional fields? (${labels})`,
  INGESTION_PROMPT_OPTIONAL_GROUP: (label: string): string => `Configure ${label}?`,
  INGESTION_PROMPT_NOT_SET: '(not set)',
  INGESTION_PROMPT_SECRET_FILE: (label: string): string =>
    `${label} — path to a file containing it (not displayed)`,
  INGESTION_PROMPT_SECRET_FILE_BAD: 'Cannot read that file.',
  INGESTION_PROMPT_REQUIRED: 'This field is required.',

  // The ingestion endpoint answered, but not with the shape its contract promises.
  INGESTION_SPEC_MISSING: (connectorId: string): string =>
    `The ingestion service returned no configuration specification for connector ${connectorId}.`,
} as const;
