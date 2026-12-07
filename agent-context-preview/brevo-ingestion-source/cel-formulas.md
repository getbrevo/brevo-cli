# Formulas for a Brevo ingestion source

Reference for `brevo-ingestion-source`, step 3. A formula computes a field from the stream's fields and is written in **CEL** (Common Expression Language). Brevo's CEL environment has its own function names and call forms, so **the live list from `cel config` is the only authority**; a function remembered from another CEL environment may not exist here, or may be called differently.

## Workflow

### 1. Build the fields file

A JSON object from field name to type, taken from the stream's fields (`streams --json`, under `schema.fields`):

```json
{ "email": { "type": "string" }, "first_name": { "type": "string" }, "age": { "type": "string" } }
```

Types: `null`, `boolean`, `integer`, `number`, `string`, `duration`, `timestamp`, `object`, `array`, `map`, `dynamic`, `unknown`. Refer to a field by its name in a formula (`first_name`, not `record.first_name`).

### 2. Read what the environment offers

```
brevo ingestion cel config --fields-file fields.json
brevo ingestion cel config --fields-file fields.json --json
```

It lists your variables with their types, every function, and every operator. In `--json`, each function has its `signatures`: the types it takes, the type it returns, and, when it has a `memberType`, that it is called **on a value** (`email.normalizeEmail()`). A signature with no `memberType` is called as a plain function (`round(total_spent)`). Read the signature before you write the call.

### 3. Write the formulas, then validate them all at once

```json
{ "full_name": "first_name + ' ' + last_name" }
```

```
brevo ingestion cel validate --fields-file fields.json --formulas-file formulas.json
brevo ingestion cel validate --fields-file fields.json --formulas-file formulas.json --json
```

Validate every formula in one call. A formula may use another formula (the result lists it under `depends_on`), and a change to one can change the type another sees.

**An invalid formula still exits `0`.** Read the result:

- readable view: `✓ name  type` for each good formula, `✗ name` and the reason for each bad one, and a last line such as `3 of 3 formulas are not valid`;
- `--json`: `valid` overall, and per formula `is_valid`, `depends_on` (the fields and formulas it uses), `data_type` (the type it produces) and `errors`, each with a line and column.

Validation checks **types and names**. It does not run your data through the formula, so it cannot tell you what a formula does with an empty or malformed value. Check that with a small first sync and the trace (`syncs traces`).

### 4. Fix and re-validate everything

Fix only the formulas with errors, then validate **all** of them again.

### 5. Check the result type against the attribute

A valid formula reports the type it produces. It must fit the attribute it will fill:

```
brevo ingestion targets attributes assignable --target contacts.contact --fields-file fields.json --formulas-file formulas.json --json > assignable.json
```

The answer is large (every attribute each field or formula can fill), so write it to a file. If a type doesn't fit, change the formula, choose another attribute, or leave the field unmapped. Don't change the type of an existing attribute.

## Formulas that validate

Each of these was accepted by `cel validate` on 2026-12-07, against string fields `email`, `phone`, `age`, `price`, `date_string`, `first_name`, `last_name`, `loyalty_tier`, a number field `total_spent` and an integer field `order_count`. The result type is what validation reported.

| Purpose | Formula | Result |
| --- | --- | --- |
| Normalize an email | `email.normalizeEmail()` | string |
| Normalize a phone number (ask the user the country) | `phone.normalizePhoneNumber("US")` | string |
| Lower-case and trim | `email.trim().toLower()` | string |
| Text to integer | `age.asInt()` | integer |
| Text to integer, with a fallback value | `age.asInt(0)` | integer |
| Text to decimal | `price.asDouble()` | number |
| Text to decimal, with a fallback value | `price.asDouble(0.0)` | number |
| Text to timestamp | `date_string.asTimestamp()` | timestamp |
| Year of a date | `date_string.asTimestamp().getFullYear()` | integer |
| Combine fields | `first_name + ' ' + last_name` | string |
| Combine, replacing a missing part | `first_name.ifNull('') + ' ' + last_name.ifNull('')` | string |
| Number to text | `order_count.asString()` | string |
| Number to text (standard form) | `string(order_count)` | string |
| Integer to decimal (standard form) | `double(order_count)` | number |
| Text to integer (standard form) | `int(loyalty_tier)` | integer |
| Regex match, standard form | `loyalty_tier.matches('^[0-9]+$')` | boolean |
| Decimal to integer | `total_spent.asInt()` | integer |
| Round a decimal | `round(total_spent)` | integer |
| Divide a decimal by an integer | `order_count > 0 ? total_spent / order_count.asDouble() : 0.0` | number |
| Test text against a regex | `loyalty_tier.regexMatch('^[0-9]+$') ? loyalty_tier.asInt() : 0` | integer |
| Conditional text | `loyalty_tier.regexMatch('^[0-9]+$') ? 'Tier ' + loyalty_tier : loyalty_tier` | string |
| Empty-string check | `age == '' ? 0 : age.asInt()` | integer |
| Part of a string | `email.split('@')[1]` | string |
| First letter, upper-cased | `first_name.substring(0, 1).toUpper()` | string |
| Remove characters | `phone.regexReplace('[^0-9+]', '')` | string |
| Replace text | `phone.replace('-', '')` | string |
| Capitalize | `first_name.toTitleCase()` | string |
| Is it missing? | `email.isNull()` | boolean |
| Starts with | `phone.startsWith('+')` | boolean |
| Length | `first_name.size()` | integer |
| Use another formula | `age_int + 1`, where `age_int` is the formula `age.asInt()` | integer |

What a formula does with real data (an invalid number, an empty phone) is not covered by validation. The forms that take a fallback value (`asInt(0)`, `asDouble(0.0)`) are the ones to try first when a field can be malformed; confirm with the trace.

## Forms that fail here

These are common in other CEL environments, and each was **rejected** by `cel validate` with the reason shown. Don't write them.

| Written as | Why it fails |
| --- | --- |
| `email != null ? ... : ...` | `found no matching overload for '_!=_' applied to '(string, null)'`: a string field can't be compared with `null`. Use `email.isNull()`, or `email.ifNull(...)`. |
| `first_name ?? ""` | Syntax error: there is no `??` operator. Use `ifNull`. |
| `email.normalize(email)` | `undeclared reference to 'normalize'`: the function is `normalizeEmail`, called on the value. |
| `total_spent / order_count` | `found no matching overload for '_/_' applied to '(double, int)'`: convert one side, for example `order_count.asDouble()`. |
| `total_spent.round()` | `found no matching overload for 'round' applied to 'double.()'`: `round` is a plain function, `round(total_spent)`. |
| `isNull(email)` | `found no matching overload for 'isNull' applied to '(string)'`: `isNull` is called on the value, `email.isNull()`. |

When you add a formula to this file, validate it first and record the result type.
