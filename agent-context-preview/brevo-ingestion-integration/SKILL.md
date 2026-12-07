---
name: brevo-ingestion-integration
description: "Connect a database, warehouse or file server to Brevo data ingestion with the Brevo CLI (`brevo ingestion connect`) — check the account may use ingestion, find the connector and the settings it takes, handle credentials safely, test the connection, create the integration and confirm it can read data. Step 1 of ingestion setup; after it, use the brevo-ingestion-source skill. Use when asked to connect a data source, add a PostgreSQL, MySQL, BigQuery, Snowflake or SFTP integration, change or delete an integration, or fix an integration whose connection test or streams fail. Activates on: brevo ingestion, ingestion integration, connect data source, brevo ingestion connect, sftp integration, postgresql integration, mysql integration, bigquery integration, snowflake integration, connector settings."
---

# Brevo ingestion: connect an integration

You are setting up the connection between Brevo and an outside data source with the `brevo ingestion` commands. This is step 1. When the integration exists and can read data, hand its ID to the `brevo-ingestion-source` skill.

## Availability — read first

- `brevo ingestion` exists in **preview builds only**. If `brevo ingestion --help` answers `unknown command 'ingestion'`, this install does not have it. Don't look for another route and don't call the API by hand: say so and stop.
- The organization needs an **ingestion plan**. Without one every command exits `1` with *"Data ingestion isn't available on your current Brevo plan."* That is an account matter: tell the user to upgrade, and stop.
- `brevo ingestion <command> --help` is the source of truth for flags and JSON shapes. This file is the workflow around it.

## How the commands behave

- Every command takes `--json`. With `--json`, or with no terminal, a command **never prompts**: it fails naming the missing option. Deleting then needs `--force`.
- Exit `0` is success. `1` is any refusal or failure, with the reason on stderr (and under `--json`, as `{"error": {...}}` on stdout). `3` means the session expired: run `brevo login`.
- A very large `--json` answer (a long attribute list, a trace) can be cut off when piped on older builds. Redirect it to a file (`> out.json`) rather than piping it.

## Steps

### 1. Confirm the account

Run `brevo whoami` and show the user the organization it names. Ask them to confirm it is the one the integration belongs to. If not, stop and have them `brevo login` as the right account.

### 2. Find the connector

```
brevo ingestion connectors list --json
```

Connector IDs are **UUIDs**, not names. Take the ID of the one the user wants; if the name isn't there, show what is. A connector that is missing for this organization is not something to work around.

### 3. Learn which settings it takes

```
brevo ingestion connectors get --connector <connector-id>        # readable
brevo ingestion connectors get --connector <connector-id> --json  # fields, example, warnings
```

This prints each setting with its type, whether it is required, its default or allowed values, and — for a secret — the environment variable that carries it. A setting with **Applies when** only matters once its choice is made (for example an authentication method). The **example** is the JSON shape `connect --secrets-stdin` reads. Always use this live list, not a remembered one: connectors differ, even two that read the same protocol.

### 4. Handle the values

- **Non-secret settings** (host, port, user, paths): `--field key=value`, repeated. Nested settings use their dotted path, as printed: `--field file_type.separator=,`.
- **Secrets** (passwords, keys, tokens): **never** `--field`, never on a command line, never in this conversation. If the user types a secret to you, don't repeat it. Give each secret by one of:
  - a JSON file the **user** writes and keeps private (`chmod 600`), passed with `--secrets-stdin < file` — the file may hold every setting, secret or not, in the nested shape the `connectors get` example shows;
  - the `BREVO_INGESTION_FIELD_<PATH>` environment variable, the path upper-cased with nested parts joined by `__` (`credentials.auth_user_password` is `BREVO_INGESTION_FIELD_CREDENTIALS__AUTH_USER_PASSWORD`);
  - in a terminal, the prompts of `brevo ingestion connect`, which mask what is typed. You cannot drive those; ask the user to run it themselves if they prefer.
- Ask the user to prepare the file and give you only its **path**. Never print or `cat` it.
- An empty string is the same as not set.
- Recommend a read-only account on the source, and a name that says what and where: `SFTP exports - production`, not `test2`.

### 5. Connect

```
brevo ingestion connect --connector <connector-id> --name "<name>" --secrets-stdin --json < <private-file>
```

The configuration is **tested first**; the integration is created only if the test passes. On success the output is `{"integration_id": "...", "connector_id": "...", "name": "..."}` — keep the ID. On failure the command exits `1` with the connector's own message and **nothing is created**.

Do not hammer a failing login. Repeated failures can lock the account on the source. After one failure, read the message, tell the user what it points to, and let them check the login outside the CLI before a second try. Typical causes:

- *authentication failed*: wrong user or password, or the server refuses that method (try the other authentication choice if the connector has one);
- *permission denied / no such file*: the account can't read the path or table;
- *timeout, connection refused, name not resolved*: host, port, firewall or allowlisting;
- *certificate errors*: the connector's SSL setting.

### 6. Check it can read data

```
brevo ingestion integrations get --integration <integration-id>    # secrets are masked
brevo ingestion streams --integration <integration-id> --refresh
```

`streams` lists what the source offers: tables, or files that match the file pattern. **Right after `connect` the first `streams` call can come back empty**, even with `--refresh`; wait a few seconds and run it again before concluding anything. If it stays empty, the connection works but nothing matches: check the file pattern, the folder, and that the file really is there and has a header row.

When streams appear, hand off: *use `brevo-ingestion-source` with this `integration_id`*.

## Changing or removing an integration

- `brevo ingestion integrations test --integration <id>` re-checks the connection as stored, and saves nothing. Add `--name` or `--field` to test a change first.
- `brevo ingestion integrations update --integration <id> --name ... --field ...` tests the change and saves it only if it connects. Anything not supplied stays as stored, **secrets included**: give a secret again only to change it. An unknown setting is refused with the list of valid ones.
- `brevo ingestion integrations delete --integration <id> --force` removes the integration **and every source under it**. It cannot be undone: confirm with the user first, and name what will go. Without `--force` and without a terminal it refuses.

## Hard rules

1. Never put a secret on a command line, in `--field`, in a file you create, or in your own output. The user writes the private file.
2. Never create an integration whose test failed, and never retry a failing login in a loop.
3. Use connector and integration **IDs**, as printed by the CLI, not names.
4. Don't delete anything without the user's explicit yes for that specific integration.
5. When a command is missing or a flag is refused, the install is probably older than this skill: check `brevo --version` and say so, rather than hunting for a workaround.
