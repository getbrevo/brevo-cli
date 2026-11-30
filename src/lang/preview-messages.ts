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

  // --- brevo ingestion connectors get --------------------------------------------------
  INGESTION_CONNECTORS_GET_REQUIRED:
    '--connector is required.\n\n' +
    '  Do this:   run brevo ingestion connectors list to see connector IDs, then pass one with --connector <id>.',
  INGESTION_CONNECTORS_GET_HEADER: 'Connector',
  INGESTION_CONNECTORS_GET_SETTINGS: 'Settings',
  INGESTION_CONNECTORS_GET_NO_SETTINGS: 'This connector takes no settings.',
  INGESTION_CONNECTORS_GET_EXAMPLE:
    'Example configuration (the settings asked for by default, with stand-in values)',

  // --- brevo ingestion connect ---------------------------------------------------------
  INGESTION_CONNECT_PROMPT_CONNECTOR: 'Which connector do you want to connect?',
  INGESTION_CONNECT_PROMPT_NAME: 'Name this integration',
  INGESTION_CONNECT_FETCHING_SPEC: 'Loading the connector configuration...',
  INGESTION_CONNECT_TESTING: 'Testing the connection...',
  INGESTION_CONNECT_CREATING: 'Creating the integration...',

  INGESTION_CONNECT_CONNECTOR_REQUIRED:
    '--connector is required when there is no terminal to ask in.\n\n' +
    '  Do this:   run brevo ingestion connectors list to see connector IDs, then pass one with --connector <id>.',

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
  INGESTION_GET_FETCHING_SPEC: 'Loading the connector configuration...',
  INGESTION_GET_PROMPT: 'Which integration?',
  INGESTION_GET_ID_REQUIRED:
    '--integration is required when there is no terminal to ask in.\n\n' +
    '  Do this:   run brevo ingestion integrations list to see integration IDs, then pass one with --integration <id>.',
  INGESTION_GET_NOT_FOUND: (id: string): string =>
    `No integration has the ID "${id}".\n\n  Do this:   run brevo ingestion integrations list to see your integrations.`,
  INGESTION_GET_CONFIG_NOTE: 'Secret values are never shown.',

  // --- Flags the discovery commands need, and what to do when they are missing ----------
  INGESTION_INTEGRATION_REQUIRED:
    '--integration is required.\n\n' +
    '  Do this:   run brevo ingestion integrations list to see integration IDs, then pass one with --integration <id>.',
  INGESTION_SOURCE_REQUIRED:
    '--source is required.\n\n' +
    '  Do this:   run brevo ingestion sources list --integration <id> to see source IDs, then pass one with --source <id>.',
  INGESTION_SYNC_REQUIRED:
    '--sync is required.\n\n' +
    '  Do this:   run brevo ingestion syncs list --integration <id> --source <id> to see sync job IDs, then pass one with --sync <id>.',
  INGESTION_TARGET_REQUIRED:
    '--target is required.\n\n' +
    '  Do this:   run brevo ingestion targets list to see target object IDs (for example contacts.contact), then pass one with --target <id>.',
  INGESTION_SYNC_INVALID: (value: string): string =>
    `--sync must be the numeric ID of a sync job, not "${value}".\n\n` +
    '  Do this:   run brevo ingestion syncs list --integration <id> --source <id> to see sync job IDs.',
  INGESTION_LIMIT_INVALID: (max: number): string =>
    `--limit must be a whole number between 1 and ${max}.`,

  INGESTION_SOURCE_NOT_FOUND: (id: string): string =>
    `No source has the ID "${id}" in this integration.\n\n` +
    '  Do this:   run brevo ingestion sources list --integration <id> to see its sources.',
  INGESTION_SYNC_NOT_FOUND: (id: string): string =>
    `Nothing was found for sync job ${id}.\n\n` +
    '  Do this:   check the integration, source and sync IDs: brevo ingestion syncs list --integration <id> --source <id>',
  INGESTION_TARGET_NOT_FOUND: (id: string): string =>
    `No target object has the ID "${id}".\n\n` +
    '  Do this:   run brevo ingestion targets list to see the target objects.',

  // --- brevo ingestion streams ----------------------------------------------------------
  INGESTION_STREAMS_FETCHING: 'Fetching streams...',
  INGESTION_STREAMS_HEADER: 'Streams',
  INGESTION_STREAMS_EMPTY:
    'This integration exposes no streams.\n\n' +
    "  Do this:   check the integration's configuration, then run this again with --refresh to bypass the cache.",
  INGESTION_STREAMS_TOTAL: (count: number): string => `${count} stream${count === 1 ? '' : 's'}`,
  // An unreachable data source is a state to fix and retry, not a failure of the command.
  INGESTION_STREAMS_UNREACHABLE: (detail: string): string =>
    `The data source could not be read${detail ? `: ${detail}` : '.'}\n\n` +
    "  Do this:   check the integration's configuration and that the source is reachable, then run this again with --refresh.",

  // --- brevo ingestion targets ----------------------------------------------------------
  INGESTION_TARGETS_FETCHING: 'Fetching target objects...',
  INGESTION_TARGETS_HEADER: 'Target objects',
  INGESTION_TARGETS_EMPTY: 'No target objects are available.',
  INGESTION_TARGETS_TOTAL: (count: number): string =>
    `${count} target object${count === 1 ? '' : 's'}`,
  INGESTION_TARGET_ATTRIBUTES_FETCHING: 'Fetching attributes...',
  INGESTION_TARGET_ATTRIBUTES_HEADER: 'Attributes',
  INGESTION_TARGET_ATTRIBUTES_EMPTY: 'This target object has no attributes.',
  INGESTION_TARGET_ATTRIBUTES_TOTAL: (count: number): string =>
    `${count} attribute${count === 1 ? '' : 's'}`,
  INGESTION_TARGET_ATTRIBUTES_REQUIRED: 'Map at least one attribute from each group:',
  INGESTION_TARGET_ASSOCIATIONS_FETCHING: 'Fetching associations...',
  INGESTION_TARGET_ASSOCIATIONS_HEADER: 'Associations',
  INGESTION_TARGET_ASSOCIATIONS_EMPTY: 'This target object has no associations.',
  INGESTION_TARGET_ASSOCIATIONS_TOTAL: (count: number): string =>
    `${count} association${count === 1 ? '' : 's'}`,

  // --- brevo ingestion sources ----------------------------------------------------------
  INGESTION_SOURCES_FETCHING: 'Fetching sources...',
  INGESTION_SOURCES_HEADER: 'Sources',
  INGESTION_SOURCES_EMPTY: 'This integration has no sources yet.',
  INGESTION_SOURCES_TOTAL: (count: number): string => `${count} source${count === 1 ? '' : 's'}`,
  INGESTION_SOURCE_FETCHING: 'Fetching the source...',
  INGESTION_SOURCE_HEADER: 'Source',
  INGESTION_SOURCE_DELETING: 'Deleting the source...',
  INGESTION_SOURCE_DELETED: (id: string): string => `Deleted source ${id}.`,
  INGESTION_SOURCE_DELETE_CONSEQUENCE: 'This deletes the source and stops any sync running on it.',

  // --- brevo ingestion integrations delete ----------------------------------------------
  INGESTION_DELETE_ID_REQUIRED:
    '--integration is required.\n\n' +
    '  Do this:   run brevo ingestion integrations list to see integration IDs, then pass one with --integration <id>.',
  INGESTION_INTEGRATION_DELETING: 'Deleting the integration...',
  INGESTION_INTEGRATION_DELETED: (id: string): string => `Deleted integration ${id}.`,
  INGESTION_INTEGRATION_DELETE_CONSEQUENCE:
    'This deletes the integration and every source under it.',

  // --- Confirming a delete ---------------------------------------------------------------
  INGESTION_DELETE_PROMPT: (what: string): string => `Delete ${what}? This cannot be undone.`,
  INGESTION_DELETE_CANCELLED: 'Cancelled. Nothing was deleted.',
  INGESTION_DELETE_NEEDS_FORCE: (what: string): string =>
    `Deleting ${what} cannot be undone, and there is no terminal to confirm in.\n\n` +
    '  Do this:   run it again with --force to confirm.',

  // --- brevo ingestion syncs ------------------------------------------------------------
  INGESTION_SYNCS_FETCHING: 'Fetching syncs...',
  INGESTION_SYNCS_HEADER: 'Syncs',
  INGESTION_SYNCS_EMPTY: 'This source has not synced yet.',
  INGESTION_SYNCS_TOTAL: (count: number): string => `${count} sync${count === 1 ? '' : 's'}`,
  INGESTION_SYNCS_MORE: 'Older syncs exist: raise --limit to see more.',
  INGESTION_SYNC_FETCHING: 'Fetching the sync...',
  INGESTION_SYNC_HEADER: 'Sync',
  INGESTION_SYNC_ERRORS_FETCHING: 'Fetching error samples...',
  INGESTION_SYNC_ERRORS_HEADER: 'Error samples',
  INGESTION_SYNC_ERRORS_EMPTY: 'This sync has no error samples.',
  INGESTION_SYNC_ERRORS_RECORDS_NOTE:
    'Record contents are your data and are not shown here. Use --json to read them.',
  INGESTION_SYNC_TRACES_FETCHING: 'Downloading the trace log...',
  INGESTION_SYNC_TRACES_WRITTEN: (path: string, bytes: number): string =>
    `Wrote ${bytes} bytes to ${path}.`,
  INGESTION_SYNC_TRACES_EXISTS: (path: string): string =>
    `${path} already exists.\n\n  Do this:   choose another path, or remove the file first.`,
  INGESTION_SYNC_TRACES_UNWRITABLE: (path: string): string => `Cannot write ${path}.`,
  INGESTION_SYNC_TRACES_NOTE:
    'The trace log contains rows from your data, so the file is readable only by you.',

  // --- brevo ingestion cel, and the fields / formulas input they share -------------------
  INGESTION_CEL_STDIN_CONFLICT:
    '--fields-stdin and --formulas-stdin cannot both read stdin.\n\n' +
    '  Do this:   put one of them in a file, with --fields-file or --formulas-file.',
  // The OpenAPI file documents a formula as `{ expression }`; the service decodes a string.
  INGESTION_FORMULAS_NOT_STRINGS: (names: string[]): string =>
    `Each formula must be a CEL expression written as a string (not an object): ${names.join(', ')}.\n\n` +
    `  Do this:   use a map of field name to expression, for example {"full_name": "first_name + ' ' + last_name"}.`,
  INGESTION_CEL_CONFIG_FETCHING: 'Loading the CEL editor configuration...',
  INGESTION_CEL_CONFIG_HEADER: 'CEL editor configuration',
  INGESTION_CEL_CONFIG_SECTION: (title: string, count: number): string => `${title} (${count})`,
  INGESTION_CEL_VALIDATE_FETCHING: 'Validating the formulas...',
  INGESTION_CEL_VALIDATE_HEADER: 'Formulas',
  INGESTION_CEL_VALIDATE_EMPTY: 'The server returned no results for these formulas.',
  INGESTION_CEL_VALIDATE_ALL_VALID: (count: number): string =>
    count === 1 ? 'The formula is valid.' : `All ${count} formulas are valid.`,
  INGESTION_CEL_VALIDATE_SOME_INVALID: (invalid: number, total: number): string =>
    `${invalid} of ${total} formula${total === 1 ? ' is' : 's are'} not valid.`,
  INGESTION_CEL_ERROR_AT: (line: number, column: number): string =>
    `line ${line}, column ${column}`,
  INGESTION_CEL_ERROR_CYCLE: (fields: string): string =>
    `The formulas depend on each other in a loop: ${fields}`,
  INGESTION_CEL_ERROR_UNSUPPORTED_TYPE:
    'The formula produces a type that cannot be used as a field.',
  INGESTION_CEL_ERROR_UNKNOWN: (type: string): string => `Problem of type ${type}.`,
  INGESTION_ASSIGNABLE_FETCHING: 'Finding assignable attributes...',
  INGESTION_ASSIGNABLE_HEADER: 'Assignable attributes',
  INGESTION_ASSIGNABLE_EMPTY: 'No fields were given.',
  INGESTION_ASSIGNABLE_NONE: 'no attribute fits this type',

  // --- Creating and running sources, creating attributes ------------------------------
  INGESTION_SOURCE_SPEC_PROBLEMS: (lines: string[]): string =>
    `The source specification is missing or has wrong values:\n${lines.map((line) => `  - ${line}`).join('\n')}\n\n` +
    '  Do this:   see the specification of an existing source with brevo ingestion sources get --json.',
  INGESTION_SOURCE_SPEC_MISSING_KEY: (key: string): string => `"${key}" is required`,
  INGESTION_SOURCE_SPEC_BAD_FIELD_NAMES:
    '"stream_field_names" must be a list of at least one field: the names `brevo ingestion streams` prints',
  INGESTION_SOURCE_SPEC_BAD_FREQUENCY: (value: string, allowed: string[]): string =>
    `"sync_frequency" is "${value}", but must be one of: ${allowed.join(', ')}`,
  // The server's reasons, one per line. The wording is the server's, cleaned; a reason that
  // names a field or an attribute says which.
  INGESTION_REQUEST_INVALID: (what: string, lines: string[], more: number): string =>
    `The ${what} is not valid:\n${lines.map((line) => `  - ${line}`).join('\n')}` +
    (more > 0 ? `\n  ... and ${more} more` : '') +
    `\n\n  Do this:   fix ${lines.length === 1 && more === 0 ? 'it' : 'them'} and run this again.`,
  INGESTION_SOURCE_CREATING: 'Creating the source...',
  INGESTION_SOURCE_CREATED: (name: string, id: string): string =>
    `Created source "${name}" (${id}).`,
  INGESTION_SOURCE_CREATED_NEXT: (integrationId: string, sourceId: string): string =>
    `Start its first sync with: brevo ingestion sources sync --integration ${integrationId} --source ${sourceId}`,
  INGESTION_SOURCE_UPDATING: 'Updating the source...',
  INGESTION_SOURCE_UPDATED: (id: string): string => `Updated source ${id}.`,
  INGESTION_CHANGE_IN_PROGRESS:
    'Another change to this source is still in progress.\n\n' +
    '  Do this:   wait for it to finish, then run this again.',
  INGESTION_SYNC_TYPE_INVALID: (value: string): string =>
    `--type must be "sync" or "refresh", not "${value}".`,
  INGESTION_SOURCE_SYNCING: 'Starting the sync...',
  INGESTION_SOURCE_SYNC_QUEUED: (type: string, status: string): string =>
    `Queued a ${type} (status: ${status}).`,
  INGESTION_SOURCE_SYNC_FOLLOW: (integrationId: string, sourceId: string): string =>
    `It takes a moment to appear, and a first sync can take hours. Follow it with: brevo ingestion syncs list --integration ${integrationId} --source ${sourceId}`,
  INGESTION_SOURCE_SYNC_RUNNING: (sourceId: string): string =>
    `A sync is already running for source ${sourceId}.\n\n` +
    '  Do this:   follow it with brevo ingestion syncs list, or cancel it with brevo ingestion sources cancel.',
  INGESTION_SOURCE_CANCELLING: 'Cancelling the sync...',
  INGESTION_SOURCE_CANCELLED: (status: string): string =>
    `Cancelled the running sync (status: ${status}).`,
  INGESTION_SOURCE_CANCEL_NOTHING:
    'There is nothing to cancel: no sync is running for this source.',
  INGESTION_SOURCE_CANCEL_FINISHED: (status: string): string =>
    `There is nothing to cancel: the last run already ended (status: ${status}).`,
  INGESTION_ATTRIBUTE_LABEL_REQUIRED:
    '--label is required.\n\n' +
    '  Do this:   pass the name people will see for the attribute, for example --label "Customer tier".',
  INGESTION_ATTRIBUTE_SPEC_PROBLEMS: (lines: string[]): string =>
    `The attribute type is missing or has wrong values:\n${lines.map((line) => `  - ${line}`).join('\n')}\n\n` +
    '  Do this:   pass a JSON object with a "type", for example {"type": "text"}.',
  INGESTION_ATTRIBUTE_CREATING: 'Creating the attribute...',
  INGESTION_ATTRIBUTE_CREATED: (key: string, label: string): string =>
    `Created attribute ${key} ("${label}").`,
  INGESTION_ATTRIBUTE_CREATED_NEXT:
    'Map a source field to it with this key as the attribute_id of a mapping entry.',

  // --- brevo ingestion integrations update / test -------------------------------------
  INGESTION_INTEGRATION_ID_REQUIRED:
    '--integration is required.\n\n' +
    '  Do this:   run brevo ingestion integrations list to see integration IDs, then pass one with --integration <id>.',
  INGESTION_UPDATE_NOTHING:
    'There is nothing to change.\n\n' +
    '  Do this:   give a new --name, or the fields to change with --field, --config-file or --secrets-stdin.',
  INGESTION_UPDATE_INVALID: (lines: string[]): string =>
    `The change is not valid:\n${lines.map((line) => `  - ${line}`).join('\n')}`,
  INGESTION_UPDATE_FETCHING: 'Fetching the integration...',
  INGESTION_UPDATE_SPEC: 'Loading the connector configuration...',
  INGESTION_UPDATE_TESTING: 'Testing the new configuration...',
  INGESTION_UPDATE_TEST_FAILED: (message: string): string =>
    `The new configuration did not connect, so nothing was changed.${message ? `\n\n  The connector said: ${message}` : ''}`,
  INGESTION_UPDATING: 'Updating the integration...',
  INGESTION_UPDATED: (name: string, id: string): string => `Updated "${name}" (integration ${id}).`,
  INGESTION_UPDATED_CHANGED: (paths: string[]): string =>
    `Changed: ${paths.join(', ')}. Secret values are never shown.`,
  INGESTION_UPDATE_BUSY:
    'Another change to this integration is still in progress.\n\n' +
    '  Do this:   wait for it to finish, then run this again.',
  INGESTION_TEST_TESTING: 'Testing the connection...',
  INGESTION_TEST_OK_CURRENT: (name: string): string => `The connection to "${name}" works.`,
  INGESTION_TEST_OK_PROPOSED: (name: string): string =>
    `The new configuration for "${name}" connects. Nothing was saved.`,
  INGESTION_TEST_FAILED: (message: string): string =>
    `The connection test failed.${message ? `\n\n  The connector said: ${message}` : ''}`,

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

  // --- --help text ----------------------------------------------------------------------
  // Notes shown on a command's help screen, after its options (see `CommandDefinition.notes`).
  // Written as the screen shows them: two-space indents, one paragraph per entry. IDs in
  // examples are placeholders.
  INGESTION_HELP_OVERVIEW:
    'Ingestion reads a table or file (a "stream") from an outside data source and writes its\n' +
    'rows to a Brevo object, such as contacts. It needs an ingestion plan: without one, commands\n' +
    'exit 1 with "Data ingestion isn\'t available on your current Brevo plan."',
  INGESTION_HELP_WORKFLOW:
    'Workflow:\n' +
    '  1. connectors      List the data sources you can connect (`connectors list`) and the\n' +
    '                     settings one takes (`connectors get`)\n' +
    '  2. connect         Connect one (this creates an integration)\n' +
    "  3. streams         See what the integration can read, and each stream's fields\n" +
    '  4. targets         Pick the Brevo object to fill: `targets list`, then its attributes\n' +
    '                     (`targets attributes list`) and associations (`targets associations list`)\n' +
    '  5. cel             Optional: check formulas that compute fields (`cel validate`)\n' +
    '  6. sources create  Describe which stream fills which attributes (a JSON specification)\n' +
    '  7. sources sync    Start the first sync\n' +
    '  8. syncs           Follow the run (`syncs list`) and see why records failed (`syncs errors`)\n' +
    '\n' +
    "Run `brevo ingestion <command> --help` for a command's options and the JSON it takes.",
  INGESTION_HELP_SCRIPTING:
    'In scripts: add --json for machine-readable output. With --json, and with no terminal, a\n' +
    'command never prompts: it fails naming the option that is missing. Deleting then needs --force.',

  // Secrets, for `connect`, `integrations test` and `integrations update`.
  INGESTION_HELP_CONNECTORS_GET:
    "Prints the settings the connector's configuration takes, as `connect` would ask for them:\n" +
    'each one with its type, whether it is required, its default or allowed values, and, for a\n' +
    'secret, the environment variable that carries it. A setting that depends on a choice\n' +
    '("Applies when") only matters once that choice is made. The example is the JSON shape\n' +
    '`connect --secrets-stdin` reads; fill in the stand-in values.',

  INGESTION_HELP_SECRETS:
    'Secret fields (passwords, keys, tokens) are never taken from --field, which would put them\n' +
    'in your shell history. Give each one by:\n' +
    '  environment       BREVO_INGESTION_FIELD_<NAME>: the field name in upper case, with a nested\n' +
    '                    path joined by "__". password is BREVO_INGESTION_FIELD_PASSWORD;\n' +
    '                    tunnel_method.ssh_key is BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY\n' +
    '  --secrets-stdin   a JSON object on stdin, for example {"password": "..."}\n' +
    '  --config-file     only with --allow-secrets-in-file, and the file must be private\n' +
    'A field given twice takes the most explicit value: --field, then stdin, then the environment,\n' +
    'then --config-file. In a terminal, anything still missing is asked for.',
  INGESTION_HELP_CONNECT:
    'The connection is tested before anything is created: if it fails, nothing is, and the\n' +
    "command exits 1 with the connector's message.",
  INGESTION_HELP_TEST:
    'With no change, this tests the integration as stored: the way to re-check one whose streams\n' +
    "will not load. A failed connection exits 1 with the connector's message. Nothing is saved.",
  INGESTION_HELP_UPDATE:
    'Only what you give changes; every other field, secrets included, stays as stored. The new\n' +
    'configuration is tested first, and if the test fails nothing is saved (exit 1).',

  // The source specification, for `sources create` and `sources update`.
  INGESTION_HELP_SPEC:
    'The specification is a JSON object. Required keys:\n' +
    '  name                  A name for the source\n' +
    "  target_object_type    The target's type: the part of `targets list`'s ID after the dot\n" +
    "  target_object_domain  The target's domain: the part before it (contacts.contact is\n" +
    '                        domain "contacts", type "contact")\n' +
    '  stream_name           The stream to read (see `streams`)\n' +
    '  stream_field_names    The stream fields to read, as an array: the names `streams` prints.\n' +
    '                        Without them the server refuses the source ("empty stream fields")\n' +
    '  sync_frequency        manually, hourly or daily\n' +
    '  mapping               Which stream field fills which attribute (below)\n' +
    'Optional keys:\n' +
    "  stream_namespace      The stream's namespace, if it has one\n" +
    '  formula_fields        {"full_name": "first_name + \' \' + last_name"}: fields computed with CEL\n' +
    '  cursor_field          The field that tells a sync which rows are new\n' +
    '  list_ids              {"add": [101], "remove": [102]}: lists every ingested contact joins or\n' +
    '                        leaves (contacts only)\n' +
    '  subscriptions         {"email": {"status": "subscribed"}, "sms": {"status": "blocklisted"}}\n' +
    '                        for every ingested contact (contacts only)',
  INGESTION_HELP_MAPPING:
    'mapping is an array with one entry per stream field (or formula field) to use:\n' +
    '  {"source_field": "email", "type": "Attribute",\n' +
    '   "attribute": {"attribute_id": "email"}}\n' +
    '  {"source_field": "company_id", "type": "AssociatedObjectIdentifier",\n' +
    '   "associated_object_identifier": {"to_object": {"domain": "contacts", "type": "company"},\n' +
    '                                    "identifier_id": "<identifier-id>"}}\n' +
    'Copy attribute_id from `targets attributes list` as printed: IDs have no prefix and their case\n' +
    'varies (for contacts: email, SMS, EXT_ID). Copy to_object and identifier_id from\n' +
    '`targets associations list`. An older object form, {"contacts:contact:EMAIL": "email"}, is\n' +
    'still accepted, but write the array.\n' +
    'In formulas, name fields as they are: first_name, not record.first_name.',
  INGESTION_HELP_SPEC_EXAMPLE:
    'Example source.json:\n' +
    '  {\n' +
    '    "name": "Customers",\n' +
    '    "target_object_type": "contact",\n' +
    '    "target_object_domain": "contacts",\n' +
    '    "stream_name": "customers",\n' +
    '    "stream_field_names": ["email", "customer_id"],\n' +
    '    "sync_frequency": "daily",\n' +
    '    "mapping": [\n' +
    '      {"source_field": "email", "type": "Attribute", "attribute": {"attribute_id": "email"}},\n' +
    '      {"source_field": "customer_id", "type": "Attribute", "attribute": {"attribute_id": "EXT_ID"}}\n' +
    '    ]\n' +
    '  }',
  INGESTION_HELP_SOURCE_UPDATE:
    'This replaces the whole specification, so give every key, not only the ones that change.\n' +
    '`sources get --json` shows the current one.',
  INGESTION_HELP_SOURCE_SYNC:
    'This returns no job ID: the sync takes a moment to appear. Follow it with `syncs list`.',

  // The attribute type, for `targets attributes create`.
  INGESTION_HELP_ATTRIBUTE_TYPE:
    'The type is a JSON object: {"type": "text"}. "type" is one of: text, date, float, number,\n' +
    'boolean, category, multi_category, multiple_category, multiple_choice, id, user.\n' +
    'The category types (category, multi_category, multiple_category, multiple_choice) also take\n' +
    'their choices: {"type": "category", "options": [{"key": "gold", "label": "Gold"}]}',

  // The two JSON files `cel` and `targets attributes assignable` read: fields, then formulas.
  INGESTION_HELP_CEL_FIELDS:
    'The fields file maps each field name to its type: {"first_name": {"type": "string"}}.\n' +
    'Types: null, boolean, integer, number, string, duration, timestamp, object, array, map,\n' +
    'dynamic, unknown. The names are the ones `streams` prints.',
  INGESTION_HELP_CEL_FORMULAS:
    'The formulas file maps a name to its expression, written as a string:\n' +
    '{"full_name": "first_name + \' \' + last_name"}. Refer to fields by name, not record.<name>.',

  INGESTION_HELP_DELETE_INTEGRATION: 'Needs --force when there is no terminal or you pass --json.',
  INGESTION_HELP_TRACES:
    'With --output, the CSV goes to a new file that only you can read (mode 0600). An existing\n' +
    'file is never overwritten: pick another path.',
} as const;
