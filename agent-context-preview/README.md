# Agent skills for features that have not shipped

Skills here document `brevo` commands that exist only in preview builds. They live outside `agent-context/` on purpose: `package.json`'s `files` ships `agent-context/` in the published package, and `SKILL.md` tells agents that every command it documents ships in every published build. A skill for a gated feature in that folder would send agents to commands the user's install does not have. This folder is not in `files`, so nothing in it is packed.

| Skill | What it covers |
| --- | --- |
| `brevo-ingestion-integration/` | `brevo ingestion` step 1: connect a data source and create the integration |
| `brevo-ingestion-source/` | `brevo ingestion` step 2: map a stream to a Brevo object, validate formulas, create and run the source |

## When the feature goes GA

Do these in the GA PR, with the `FEATURE_STAGE` change:

1. Move each skill folder into `agent-context/` (`git mv agent-context-preview/<skill> agent-context/<skill>`), and delete this folder when it is empty.
2. Add an entry per skill to `SKILL_CATALOG` in `src/skills/index.ts` (`subdir`, and `files` listing every file the skill uses, including `cel-formulas.md`).
3. Add the commands to `agent-context/SKILL.md` and `agent-context/AGENTS.md` (command table, decision tree, hard rules, exit codes) and keep the two in step.
4. Add the new skill files to the required list in `scripts/release-check.mjs`, and check how the `brevo-skills` catalog picks up skills beyond `brevo-cli`.
5. Re-read every command and flag in the skills against `brevo ingestion --help` for the released build, and re-validate the formulas in `cel-formulas.md`.
