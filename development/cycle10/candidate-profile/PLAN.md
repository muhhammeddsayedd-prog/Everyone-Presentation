# Cycle 10: Candidate profile

Branch `cycle10/candidate-profile`, based on `cycle9/latest-design` (b40c2b53).
Owner decisions are dated 2026-11-26 and recorded in `tracking/DECISIONS.md` (C10-001).

## Goal

Keep as much information about each person as we can.

- Every value carries a unit or size system, a source, evidence and an "as of" date.
- Staff can edit every value.
- Videos fill as much as they can on their own.
- Nothing is guessed that a person did not say or that staff did not confirm.

## Owner decisions (2026-11-26)

1. All field groups below are in scope.
2. Slides, PDFs and guests show only **height** (in cm). Weight and every other measurement, size and willingness field are internal.
3. Clothing sizes use EU and letter sizes by default. Each size records its system.
4. Appearance analysis (A4) runs on **every upload** with an open budget (no spend cap).
5. Reading slate text from video frames is allowed. The owner expects none in the tapes, so this phase is low priority.
6. Archive attributes become editable.
7. **Deferred:** the first-time scan of the 8,192 archive videos (6,286 people, about $170–400). Do not run it until the owner asks. The tooling may be built.
8. Measurements and sizes are stored for minors as well, together with a guardian-consent record.
9. Willingness fields are internal. Producers and editors can see and filter them. They never appear on slides, PDFs or guest links.

## Design

### 1. The 11 facts stay as they are

`eps.candidates.facts` feeds the Reviewed fingerprint, slide wording, review snapshots and saved versions, through about 10 functions. Its shape does not change.

The profile is a **separate layer**:

- New data never alters a reviewed fingerprint.
- Saved versions stay immutable.

### 2. Field registry: one source of truth

`contracts/candidate-profile-fields.json` (`candidate-profile-fields.v1`) is mirrored in:

- `packages/domain/src/profile-fields.ts`
- the SQL function `eps.profile_field_registry()`

A mirror test checks that the three copies are equal.

Each field records:

- `key`
- `group`
- `label`
- `type`: `number`, `text`, `enum`, `multi_enum`, `boolean3` (yes / no / not said), `date`, or `list`, where a list holds typed items
- `unit` (`cm`, `kg`, `years`), or `systems` for sizes
- bounds and allowed values
- `visibility` (`client` or `internal`)
- `sources` allowed
- `filter` (`facet`, `range` or none)

| Group | Fields |
|---|---|
| Identity | `name_ar`, `date_of_birth`, `age_years` (with as-of date), `nationality`, `country_of_residence`, `talent_type`, `guardian_consent` (minors: recorded / not recorded, date) |
| Body (cm/kg; stated or staff only, never inferred) | `height_cm` (**client**), `weight_kg`, `chest_cm`, `waist_cm`, `hips_cm`, `inseam_cm`, `neck_cm`, `head_cm` |
| Clothing sizes (value + system) | `top_size` (letter / EU), `trousers_size` (EU / W-L / letter), `dress_size` (EU / UK / US / letter), `suit_size` (EU), `shoe_size` (EU / UK / US), `kids_size` (age or height cm), `abaya_length_cm` |
| Appearance (A4 taxonomy keys) | `hair_length`, `hair_colour`, `hair_texture`, `hair_style`, `hair_colouring`, `facial_hair`, `glasses`, `skin_tone`, `build`, `playing_age`, `eye_colour`, `head_covering`, `visible_tattoos`, `piercings`, `distinguishing_marks` (staff text) |
| Languages and voice | `language_levels` (language + native / fluent / conversational / basic), `dialects` (Najdi, Hejazi, Southern, Gulf, Egyptian, Levantine, Iraqi, Sudanese, Yemeni, Maghrebi, other), `voice_over`, `singing` |
| Skills | `skills` (name + category sport / dance / instrument / combat / water / riding / stunt / other + level), `driving` (car, motorbike, heavy vehicle licence, manual), `occupation`, `acting_training` |
| Experience | `projects` (title or brand, year, role, kind: TVC / film / series / digital / theatre / other), `agency` |
| Willingness (internal) | `will_cut_hair`, `will_shave`, `will_travel`, `water_scenes`, `stunt_scenes`, `hijab_on_camera` (stated only) |
| Tape info (system, read-only) | duration, recorded or uploaded date, tape count, slate present (from `candidate_media`) |

Sources and their precedence:

1. `staff`
2. `video` (a statement in a transcript) or `slate` (text on a frame). Between these two, the newer "as of" date wins.
3. `appearance` (an A4 observation a person confirmed)
4. `archive` (the import)
5. `facts_parse` (parsed deterministically from the legacy `height_measurements` text)

A staff entry of "Not provided" hides every lower source.

### 3. Storage (migration m26, additive)

- `eps.candidate_profiles(candidate_id pk, row_version, updated_at)` holds one concurrency token per candidate.
- `eps.candidate_profile_values` has one row per (candidate, field, source). Columns:
  - `value jsonb`, typed per the registry
  - `unit`, `system`, `as_of date`, `raw text` (the original wording)
  - `evidence jsonb`: media id, quote, segment, or a frame asset
  - `set_by`, `set_at`
  - A unique key on (candidate, field, source).
- `eps.candidate_profile_effective(candidate)` returns the winning value for each field. A4 facets and search read from this.
- `candidate_media.duration_ms` is added and filled from the probe on new scans.
- **Archive becomes editable** through staff rows. `candidate_attributes` stays the unchanged import record. Archive values are read in as the `archive` source and mapped to taxonomy keys through `eps.appearance_supplied_key`.
- RPCs follow the m20 pattern: user JWT, capability inside the database, idempotency key, optimistic `row_version`.
  - `public.eps_get_candidate_profile(candidate)` needs `cast.read`.
  - `public.eps_update_candidate_profile(candidate, input, key)` needs `cast.write`. Its input is `{row_version, changes:[{key, value|null, unit?, system?, as_of?, clear?:bool}]}`.
- The guest and version paths get **no grant** on these tables.

### 4. Units

- Values are stored metric. The UI accepts ft/in and lb and converts them.
- The original wording is kept in `raw`.
- A unitless height in the range 40–230 is taken as cm (owner decision). Other unitless lengths are taken as cm, and unitless weights as kg.
- Display formats:
  - height: `178 cm`
  - weight: `72 kg`
  - age: `25 years`, or `18 months` below 2 years
  - sizes: `EU 42`, `M`

### 5. Slides: only height

Templates 1.4.x already caption with name and "age | height" only.

- **Snapshot seeding:** when slide wording is seeded, `height_measurements` prefers the effective `height_cm`, formatted as `178 cm`. It falls back to the legacy text when there is none.
- **Template code:** no template code changes, so registry hashes and saved versions are untouched.
- **Backfill:** deterministically parse the legacy text into `height_cm`, `weight_kg` and so on, as `facts_parse` rows that link back to the source text. This costs no AI.

### 6. Videos: extract more

**Extraction v2** (`candidate_extract_v2`):

- It keeps the same 11 facts, plus `profile` holding every field a person can state.
- Each value carries evidence `profile.<key>` with an exact quote, validated exactly like v1.
- The prompt forbids inference and asks for stated values only.
- Applying a scan writes `video`-source rows only, never touching staff rows or facts on a re-scan.

**A4 on upload:**

- After `apply_candidate_scan`, queue `candidate_appearance` for that candidate when the new setting `appearance_config.on_upload` is true. It has no spend cap; per-job cost is still recorded.
- The taxonomy moves to v2, adding `eye_colour`, `hair_style` and `piercings`, with prompt `appearance-v2`.
- Confirmed observations become the `appearance` source.

**Slate (last, behind a setting):**

- The vision frame-selection call (v2) may also return slate-card text it reads, together with the frame it came from.
- Deterministic label mapping turns it into `slate` rows.
- It is off by default.

**Re-extraction tool:**

- `tools/cycle10/reextract-profiles.mjs` re-reads transcripts that are **already stored**. It uses text calls only, defaults to a dry run, and needs `--execute`.
- The archive first-time video scan stays **deferred** (decision 7).

### 7. Search

`candidate_search_projection` gains:

- `height_cm` and `age_years` for range filters
- facet keys for sizes, dialects, skills categories, driving, eye colour, hair style and willingness

The Library filters gain a height range and these facets.

### 8. API and MCP parity

New tools:

- `get_candidate_profile`: `GET /candidates/{id}/profile`
- `update_candidate_profile`: `PATCH /candidates/{id}/profile`, needs an Idempotency-Key
- `list_candidate_profile_fields`: `GET /candidate-profile-fields`, the registry

`search_candidates` and `get_candidate_facets` accept the new filters. The contracts generator is `tools/update_cycle10_profile_contracts.py`, followed by `generate_runtime_contracts.py`.

### 9. UI

The candidate profile is grouped into sections:

- Identity
- Body and sizes
- Appearance
- Languages and voice
- Skills
- Experience
- Willingness (marked "Internal")
- Tape info

Each section:

- shows the value with its unit and a source badge. The badge shows the quote or frame, and the date.
- is edited one section at a time, with unit inputs (cm with an ft/in helper, kg with an lb helper) and size pickers per system.
- shows "Not provided" placeholders.

The existing 11-fact editor stays under "Presentation facts". The appearance review panel stays as it is.

## Phases (each committed with tests)

| Phase | Content | AI cost |
|---|---|---|
| P1 | Registry, domain types, validation, unit conversion and the legacy height text parser, with unit tests | none |
| P2 | m26 migration: profile tables, effective view, RPCs, archive source, duration column. Tested on a local replica | none |
| P3 | Central adapter, HTTP, MCP, contracts and parity tests | none |
| P4 | Profile UI sections and editing, plus e2e coverage | none |
| P5 | Search projection, Library filters (height range, new facets) | none |
| P6 | Snapshot height seeding (m27) and the legacy text backfill tool | none |
| P7 | Extraction v2 (prompt, schema, validator, worker, apply) and the re-extraction tool (dry run by default) | text only, on new uploads |
| P8 | A4 taxonomy v2 and appearance on upload | vision, on new uploads |
| P9 | Slate reading behind a setting, off by default | vision, on new uploads |

## Release (owner approval per environment)

1. Apply migrations to production with the owner's tool and receipts.
2. Release the worker (P7–P9).
3. Promote the web build.
4. Turn on extraction v2, `appearance_config.on_upload` and (optionally) slate.

The archive video scan stays deferred until the owner asks.
