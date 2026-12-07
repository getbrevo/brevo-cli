/**
 * SYNTHETIC connector specifications.
 *
 * These are NOT captured from a real connector. They are written to exercise every keyword
 * the form engine interprets, following Airbyte's connector-specification reference
 * (`airbyte_secret`, `order`, `group`/`groups`, `always_show`, `multiline`, `pattern` +
 * `pattern_descriptor`, `format`, `oneOf` told apart by a `const` discriminator). Every
 * host, key and credential in them is a placeholder. Real specs must still be captured and
 * checked against the engine before this ships — see the phase notes on the branch.
 */

/** A database-shaped spec: groups, order, a secret, an optional date, and two `oneOf`s. */
export const databaseSpec = {
  type: 'object',
  required: ['host', 'port', 'database', 'username', 'password'],
  groups: [
    { id: 'connection', title: 'Connection' },
    { id: 'advanced', title: 'Advanced' },
  ],
  properties: {
    password: {
      type: 'string',
      title: 'Password',
      description: 'Password for the user.',
      airbyte_secret: true,
      group: 'connection',
      order: 4,
    },
    host: { type: 'string', title: 'Host', group: 'connection', order: 0 },
    port: {
      type: 'integer',
      title: 'Port',
      default: 5432,
      minimum: 0,
      maximum: 65536,
      group: 'connection',
      order: 1,
    },
    database: { type: 'string', title: 'Database', group: 'connection', order: 2 },
    username: { type: 'string', title: 'Username', group: 'connection', order: 3 },
    schemas: {
      type: 'array',
      title: 'Schemas',
      items: { type: 'string' },
      group: 'advanced',
      order: 5,
    },
    start_date: {
      type: ['null', 'string'],
      title: 'Start date',
      format: 'date-time',
      pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$',
      pattern_descriptor: 'YYYY-MM-DDTHH:mm:ssZ',
      group: 'advanced',
      order: 6,
    },
    jdbc_url_params: { type: 'string', title: 'JDBC URL params', group: 'advanced', order: 7 },
    ssl_mode: {
      type: 'object',
      title: 'SSL mode',
      group: 'connection',
      order: 8,
      oneOf: [
        {
          title: 'Disable',
          required: ['mode'],
          properties: { mode: { type: 'string', const: 'disable', order: 0 } },
        },
        {
          title: 'Verify full',
          required: ['mode', 'ca_certificate'],
          properties: {
            mode: { type: 'string', const: 'verify-full', order: 0 },
            ca_certificate: {
              type: 'string',
              title: 'CA certificate',
              airbyte_secret: true,
              multiline: true,
              order: 1,
            },
            client_key_password: {
              type: 'string',
              title: 'Client key password',
              airbyte_secret: true,
              order: 2,
            },
          },
        },
      ],
    },
    tunnel_method: {
      type: 'object',
      title: 'SSH tunnel',
      display_type: 'radio',
      group: 'advanced',
      order: 9,
      oneOf: [
        {
          title: 'No tunnel',
          required: ['tunnel_method'],
          properties: { tunnel_method: { type: 'string', enum: ['NO_TUNNEL'], order: 0 } },
        },
        {
          title: 'SSH key authentication',
          required: ['tunnel_method', 'tunnel_host', 'ssh_key'],
          properties: {
            tunnel_method: { type: 'string', enum: ['SSH_KEY_AUTH'], order: 0 },
            tunnel_host: { type: 'string', title: 'Tunnel host', order: 1 },
            tunnel_port: { type: 'integer', title: 'Tunnel port', default: 22, order: 2 },
            ssh_key: {
              type: 'string',
              title: 'SSH key',
              airbyte_secret: true,
              multiline: true,
              order: 3,
            },
          },
        },
      ],
    },
  },
};

/** A file-shaped spec: enum, boolean, always_show, a nested object, an array with enum items. */
export const fileSpec = {
  type: 'object',
  required: ['host', 'user'],
  properties: {
    host: { type: 'string', title: 'Host' },
    user: { type: 'string', title: 'User' },
    api_token: { type: 'string', title: 'API token', airbyte_secret: true },
    // Named like a secret, declared as one only by `airbyte_secret` — this one is not.
    password_policy_url: { type: 'string', title: 'Password policy URL' },
    file_type: {
      type: 'string',
      title: 'File type',
      enum: ['csv', 'json', 'parquet'],
      default: 'csv',
    },
    compression_level: { type: 'integer', title: 'Level', enum: [1, 5, 9] },
    recursive: { type: 'boolean', title: 'Recursive' },
    notify: { type: 'boolean', title: 'Notify', default: true },
    pool_size: { type: 'integer', title: 'Pool size', always_show: true, default: 4 },
    ratio: { type: 'number', title: 'Ratio', minimum: 0, maximum: 1 },
    day: { type: 'string', title: 'Day', format: 'date' },
    formats: {
      type: 'array',
      title: 'Formats',
      items: { type: 'string', enum: ['csv', 'json'] },
    },
    ports: { type: 'array', title: 'Ports', items: { type: 'integer' } },
    options: {
      type: 'object',
      title: 'Options',
      required: ['delimiter'],
      properties: {
        delimiter: { type: 'string', title: 'Delimiter', default: ',' },
        quote: { type: 'string', title: 'Quote character' },
        credentials: {
          type: 'object',
          title: 'Credentials',
          properties: { secret_key: { type: 'string', airbyte_secret: true, title: 'Secret key' } },
        },
      },
    },
    version: { type: 'string', const: 'v2', title: 'Version' },
  },
};

/** Constructs the engine cannot render as a typed prompt. */
export const awkwardSpec = {
  type: 'object',
  properties: {
    free_form: { type: 'object', title: 'Free form' },
    list_of_objects: {
      type: 'array',
      title: 'Rules',
      items: { type: 'object', properties: { name: { type: 'string' } } },
    },
    no_type: { title: 'No type' },
    bad_pattern: { type: 'string', title: 'Bad pattern', pattern: '([' },
    alternatives: {
      type: 'object',
      title: 'Alternatives',
      oneOf: [{ properties: { a: { type: 'string' } } }, { properties: { b: { type: 'string' } } }],
    },
  },
};
