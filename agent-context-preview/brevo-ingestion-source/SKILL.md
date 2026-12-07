---
name: brevo-ingestion-source
description: "Configure what a Brevo ingestion integration syncs, with the Brevo CLI — choose the stream, map its fields to attributes and associations of a Brevo object, add and validate CEL formulas, choose a schedule, create the source, run the first sync and read the result. Step 2 of ingestion setup; needs an integration made with the brevo-ingestion-integration skill. Use when asked to create or change a source, map fields to contact attributes, write or check a CEL formula, set a sync schedule, run or cancel a sync, or find out why records failed. Activates on: brevo ingestion source, create source, map fields, field mapping, sync frequency, cel formula, data transformation, run sync, sync errors, brevo ingestion sync."
---

# Brevo ingestion: create a source and sync it

You are configuring what one integration reads and where it lands in Brevo. This is step 2: an integration must already exist and show streams (see `brevo-ingestion-integration`). A source is **one stream mapped to one Brevo object**; a second stream is a second source.

## Availability — read first

- `brevo ingestion` exists in **preview builds only**, and needs an **ingestion plan**. `unknown command 'ingestion'` means this install lacks it; *"Data ingestion isn't available on your current Brevo plan"* means the account does. In both cases say so and stop; don't look for a workaround.
- `brevo ingestion <command> --help` is the source of truth for flags and JSON shapes. This file is the workflow around it.
- Every command takes `--json`; with `--json` or no terminal it never prompts. A very large `--json` answer can be cut off when piped on older builds, so redirect it to a file.

## A sync writes real data

A sync creates and updates real records (contacts, for the contact object) in the account. The CLI has **no command to remove records a sync created**; deleting the source or the integration does not undo them. Before the first run, confirm with the user that the account and the data are fine to write to, and prefer a small test file or table first.

## Parameters

Know these before you start; ask for what is missing:

- **`integration_id`**: from step 1.
- **Purpose**: what the data is for (contact enrichment, orders, a product catalog). It decides the stream, the target object and which fields to map.
- **Schedule**: `manually`, `hourly` or `daily` (see step 5).
- **Name**: say what and where, for example `Customers from SFTP - daily`.

## Steps

### 1. Pick the stream

```
brevo ingestion streams --integration <integration-id> [--refresh]
brevo ingestion streams --integration <integration-id> --json > streams.json
```

A stream is a table or view (databases, often with a namespace) or a file that matches the integration's file pattern. Each comes with its fields and their types; in `--json` they are under `schema.fields`. Use the stream's name exactly as printed. Choose from the purpose; don't offer to sync everything.

### 2. Pick the Brevo object and look at its attributes

```
brevo ingestion targets list
brevo ingestion targets attributes list --target contacts.contact [--json > attributes.json]
brevo ingestion targets associations list --target contacts.contact
```

- A target's ID is `domain.type` (`contacts.contact`). In a source specification the domain and the type are separate keys.
- The attribute list says which attributes are required (in `--json`, `required_attribute_definition_id_groups`). For contacts it is a group of identifiers (email, an external ID, a phone number and so on): map **at least one of each group**. A contact source that mapped only `email` was accepted.
- **Copy an attribute ID exactly as printed.** The case varies (`email`, `FIRSTNAME`, `EXT_ID`); a guess fails.
- An association links a record to another object (a vehicle to its contact). Take `to_object` and the identifier from `associations list`, and choose the identifier that matches what the source field really holds: an external ID, a Brevo ID, or an email. The related records must already exist in Brevo, so sync the parent object first.
- **A missing attribute** can be created with `targets attributes create --target <id> --label "<label>" --spec-file type.json` (`{"type": "text"}`; see `--help` for the types). It is **permanent and the CLI cannot delete it**: ask the user before creating one, and don't create attributes to be tidy.

Plan the mapping as a short table — source field, target attribute, how it is transformed — and show it to the user. Map fields that serve segmentation, automations, personalization or scoring; ask before mapping internal or audit columns, and don't map every column unless the user asks for that.

### 3. Formulas (only where a field needs changing)

A formula computes a field from the stream's fields, written in **CEL**. Use one when a field needs normalizing, converting, combining or calculating; map the rest directly. The full workflow — fields file, `cel config`, batch `cel validate`, fixing errors, checking the result type against the attribute — is in `cel-formulas.md` next to this file. In short:

1. Build a fields file from the stream's types: `{"first_name": {"type": "string"}}`.
2. `brevo ingestion cel config --fields-file fields.json` lists the variables, functions and operators that exist **here**. Use only those.
3. `brevo ingestion cel validate --fields-file fields.json --formulas-file formulas.json` checks all formulas at once. **An invalid formula still exits `0`**: read the result, don't trust the exit code.
4. `brevo ingestion targets attributes assignable --target <id> --fields-file fields.json --formulas-file formulas.json` shows which attributes each field and each valid formula can fill. A formula's result type must fit the attribute's.

Normalize email and phone fields rather than mapping them raw, unless the user says they are already clean: `email.normalizeEmail()` and `phone.normalizePhoneNumber("US")`. For a phone number, **ask the user which country the numbers belong to**; don't guess it from the data.

Brevo's CEL differs from other CEL environments, so don't write formulas from memory. Helpers are called **on the value** (`age.asInt()`, `email.isNull()`), a few are plain functions (`round(total_spent)`), a string field can't be compared with `null` (use `ifNull` or `isNull`), and there is no `??`. `cel-formulas.md` lists formulas that were validated here, and the common forms that fail, with the reason. Validation checks types, not what a formula does with bad data: confirm that with a small first sync and its trace.

### 4. Write the specification

Create `source.json`:

```json
{
  "name": "Customers from SFTP - daily",
  "target_object_domain": "contacts",
  "target_object_type": "contact",
  "stream_name": "customers.csv",
  "stream_field_names": ["email", "first_name", "last_name"],
  "sync_frequency": "daily",
  "mapping": [
    { "source_field": "email", "type": "Attribute", "attribute": { "attribute_id": "email" } },
    { "source_field": "first_name", "type": "Attribute", "attribute": { "attribute_id": "FIRSTNAME" } }
  ]
}
```

- **Required**: `name`, `target_object_domain`, `target_object_type`, `stream_name`, `stream_field_names`, `sync_frequency`, `mapping`. Without `stream_field_names` (or with an empty list) the source is refused.
- **Optional**: `stream_namespace`, `formula_fields` (`{"full_name": "first_name + ' ' + last_name"}`, computed fields; map each one by its name like a stream field), `cursor_field` (which field says a row is new), `list_ids` (`{"add": [..], "remove": [..]}`) and `subscriptions` (contacts only).
- A mapping entry is `{"source_field": "...", "type": "Attribute", "attribute": {"attribute_id": "..."}}`, or, for an association, `{"source_field": "...", "type": "AssociatedObjectIdentifier", "associated_object_identifier": {"to_object": {"domain": "...", "type": "..."}, "identifier_id": "..."}}`.
- The CLI checks the required keys and the frequency before sending; the server checks the stream, the mapping and the formulas and says which entry is wrong. There is no filter key: filter in the source system.

### 5. Choose the schedule

- `manually`: one-off imports, tests, big historical loads, or when the user wants control. **Start here for a first source.**
- `daily`: most steady uses (customer tables, catalogs, history). The sensible default once it works.
- `hourly`: only when freshness matters and the source can take the load.

Confirm the choice with the user before creating.

### 6. Create the source

```
brevo ingestion sources create --integration <integration-id> --spec-file source.json --json
```

Output: `{"source_id": "...", "integration_id": "...", "name": "..."}`. Keep the ID. A refused specification lists the reasons; fix them and run it again. To change a source later, `brevo ingestion sources get --integration <id> --source <id> --json` gives the current specification under `specification`; edit it and send **the whole thing** with `sources update` (it replaces, it doesn't merge).

### 7. Run it and read the result

```
brevo ingestion sources sync --integration <id> --source <id>            # new and changed rows
brevo ingestion sources sync --integration <id> --source <id> --type refresh   # read everything again
brevo ingestion syncs list --integration <id> --source <id>
```

`sync` returns no job ID: the run takes a moment to appear in `syncs list`. A first run can take a long time on a large source; poll every so often, not in a tight loop. A run is `pending`, `running`, then `completed`, `failed` or `cancelled`, with counts (processed, created, updated, failed).

- `brevo ingestion syncs get --integration <id> --source <id> --sync <job-id>`: status, duration and counts.
- `brevo ingestion syncs errors ... --sync <job-id>`: why records failed. Record contents appear only under `--json`; they are customer data, so don't paste them into the conversation.
- `brevo ingestion syncs traces ... --sync <job-id> --output trace.csv`: one row per record, from the raw fields to the attributes and the result. It holds personal data. `--output` writes a new file only you can read; without it the CSV goes to the terminal. Look at it for yourself and describe what you found instead of repeating rows.
- `brevo ingestion sources cancel --integration <id> --source <id>` stops a running sync. With nothing running it says so and exits `0`.

Tell the user what to check in Brevo: a few records, the mapped attributes, and the associations.

### 8. When records fail

Read `syncs errors` first, then the trace for a failing record. Typical causes:

- a required attribute or identifier has no value, or the source value is empty;
- a type doesn't fit the attribute: fix the formula or the mapping;
- an association points at a record that doesn't exist yet, or uses the wrong identifier: sync the parent first and check what the source field really holds;
- a date or number in a format the formula didn't expect.

Fix the specification or the formula, `sources update`, and run again.

## Hard rules

1. Confirm with the user before the first sync and before any `targets attributes create`; neither can be undone through the CLI.
2. Copy attribute, target and stream names exactly as printed. Use only the functions `cel config` lists.
3. An invalid formula exits `0`. Always read the validation result.
4. Never print record contents (`syncs errors --json`, traces) into the conversation.
5. `sources delete --force` and `integrations delete --force` need the user's explicit yes for that specific item.
6. When a command is missing or a flag is refused, the install is probably older than this skill: check `brevo --version` and say so.
