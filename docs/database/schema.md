# EduTrack Africa Database Schema

SQLite is the Version 1 system of record. PostgreSQL, cloud sync and remote web access remain out of scope until a later ADR approves them.

> **Status (Aug 2026):** this document is being reconciled with the academic configuration redesign (`docs/academic/Academic_Configuration_Grading_Redesign.md`, roadmap v2.1). The phase labels below follow the reorganized roadmap: the people tables were built under the old "Phase 3.1" label and now belong to Phase 4 (People, enrolment and teaching assignments), and the classes/curriculum tables serve the Phase 3 configuration slices (§9.4/§9.5) and Phase 4 enrolment (§10.4). The neutral grading-policy tables (`grading_policy`, `assessment_type_definition`, `assessment_instance`, `derived_result_definition`, `subject_result_definition`, `student_assessment_result`, `appreciation_scale`/`appreciation_band`, `policy_assignment`) are defined in the redesign doc and land with the Phase 3 migrations. The legacy single-result tables on the local Phase 5 branch (`submission_result`, `transcript`, `transcript_line`, `grade_submission`) are superseded by that model and will be rolled back under roadmap §11.0; they are not part of `develop`.

## Conventions

- Primary keys are UUID text values, except explicitly keyed metadata tables such as `schema_metadata`.
- Database columns use `snake_case`; TypeScript schema properties use `camelCase`.
- Tenant-owned tables contain a non-null `school_id` foreign key.
- Mutable records carry `created_at`, `updated_at`, `record_version` and `deleted_at`.
- Audit records are append-only and expose insert-only repository primitives.
- Tenant-local uniqueness includes `school_id`.

## Phase 1.3 and Phase 2.2 Tables

### `school`

Stores school identity and local installation configuration.

Key columns: `id`, `code`, `name`, `short_name`, `city`, `country`, `locale`, `timezone`, `currency`, `setup_status`, lifecycle metadata.

Indexes:

- `school_code_unique`

### `academic_year`

Tracks academic years for one school. Since migration `0018` the year carries an explicit lifecycle `status` (`DRAFT | ACTIVE | CLOSED`); exactly one ACTIVE year per school is enforced by the partial unique index and by the transactional rollover in the service layer.

Key columns: `id`, `school_id`, `label`, `start_date`, `end_date`, `status`, `is_current`, lifecycle metadata.

Indexes:

- `academic_year_school_id_idx`
- `academic_year_school_current_unique`
- `academic_year_school_label_unique`
- `academic_year_school_active_unique` (partial: one ACTIVE row per school)

### `term`

Tracks the trimester or semester periods inside the current academic year.

Key columns: `id`, `school_id`, `academic_year_id`, `label`, `term_number`, `start_date`, `end_date`, `is_current`, lifecycle metadata.

Indexes and constraints:

- `term_school_id_idx`
- `term_academic_year_id_idx`
- `term_academic_year_current_unique`
- `term_academic_year_label_unique`
- `term_academic_year_number_unique`
- `term_number_check`
- `term_date_range_check`

### `class_level`

Stores tenant-local curriculum levels such as `6E`, `3E` or `TLE`.

Key columns: `id`, `school_id`, `code`, `name`, `display_order`, `is_exam_year`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `class_level_school_id_idx`
- `class_level_school_code_unique`
- `class_level_school_name_unique`
- `class_level_school_order_unique`
- `class_level_display_order_check`

### `school_module_config`

Controls which implemented modules appear for a school. Phase 2.2 enables only setup and academic-structure navigation; future modules stay absent until implemented.

Key columns: `id`, `school_id`, `module_name`, `is_enabled`, `config_json`, lifecycle metadata.

Indexes and constraints:

- `school_module_config_school_id_idx`
- `school_module_config_school_module_unique`
- `school_module_config_module_name_check`

### `user`

Stores local authenticated users for Version 1 roles.

Allowed application roles: `SCHOOL_MASTER`, `TEACHER`.

Key columns: `id`, `school_id`, `username`, `password_hash`, `role`, `is_active`, `failed_login_attempts`, `locked_until`, lifecycle metadata.

Indexes:

- `user_school_id_idx`
- `user_school_id_id_unique`
- `user_school_username_unique`

### `refresh_session`

Tracks hashed rotating refresh-token sessions and session families.

Key columns: `id`, `school_id`, `user_id`, `token_hash`, `family_id`, `replaced_by_session_id`, `expires_at`, `revoked_at`, lifecycle metadata.

Indexes:

- `refresh_session_school_id_idx`
- `refresh_session_user_id_idx`
- `refresh_session_family_id_idx`
- `refresh_session_token_hash_unique`
- `refresh_session_replaced_by_idx`

### `audit_log`

Append-only tenant-scoped audit events.

Key columns: `id`, `school_id`, `actor_user_id`, `action`, `target_type`, `target_id`, `correlation_id`, `metadata_json`, `outcome`, `occurred_at`.

Indexes:

- `audit_log_school_id_idx`
- `audit_log_actor_user_id_idx`
- `audit_log_target_idx`

### `schema_metadata`

Stores local schema/seed metadata that must persist with the SQLite database. Its `key` column is a deliberate non-UUID primary-key exception because metadata records are addressed by stable names.

Key columns: `key`, `value`, `description`, `created_at`, `updated_at`, `record_version`.

## Phase 4 People Tables (students, guardians, teachers)

### `student`

Stores tenant-local students. Duplicate names are valid; the student code is the durable identity and is never reused after archive.

Key columns: `id`, `school_id`, `code`, `first_name`, `last_name`, `sex`, `date_of_birth`, `place_of_birth`, `nationality`, `photo_url`, `phone`, `email`, `address`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `student_school_id_idx`
- `student_school_last_name_idx`
- `student_school_code_unique` (strict: no archive reuse)
- `student_school_id_id_unique`
- `student_sex_check` (`M`, `F`, `AUTRE`)

### `teacher`

Stores tenant-local teachers with an optional same-school login link. Record status (`is_active`) is independent from the linked account status (`user.is_active`).

Key columns: `id`, `school_id`, `code`, `first_name`, `last_name`, `specialization`, `hire_date`, `phone`, `email`, `address`, `user_id`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `teacher_school_id_idx`
- `teacher_school_last_name_idx`
- `teacher_school_code_unique` (strict: no archive reuse)
- `teacher_school_id_id_unique`
- composite FK `(school_id, user_id)` → `user(school_id, id)`

### `guardian`

Stores tenant-local guardians (parents or responsible adults). Guardians have no code; they are identified by UUID and linked to students through `student_guardian`.

Key columns: `id`, `school_id`, `first_name`, `last_name`, `phone`, `email`, `address`, `is_active`, lifecycle metadata.

Indexes:

- `guardian_school_id_idx`
- `guardian_school_last_name_idx`
- `guardian_school_id_id_unique`

### `student_guardian`

Links students to guardians. A guardian may link to several students (siblings) and a student to several guardians, with at most one primary contact per student. Unlinking soft-archives the row so the pair can be re-linked later.

Key columns: `id`, `school_id`, `student_id`, `guardian_id`, `relationship_type`, `is_primary`, `is_emergency`, `notes`, lifecycle metadata.

Indexes and constraints:

- `student_guardian_school_id_idx`
- `student_guardian_student_id_idx`
- `student_guardian_guardian_id_idx`
- `student_guardian_school_student_guardian_unique` (one link per pair)
- `student_guardian_student_primary_unique` (at most one primary per student)
- `student_guardian_relationship_type_check` (`PERE`, `MERE`, `TUTEUR`, `AUTRE`)
- composite FKs `(school_id, student_id)` → `student(school_id, id)` and `(school_id, guardian_id)` → `guardian(school_id, id)`

## Phase 3 Configuration Tables (level curriculum, subject groups)

### `level_subject`

Level-scope curriculum matrix (roadmap §9.5): coefficient and required/optional flag per subject per level, inherited by every classroom of that level. Saving replaces the matrix atomically; removed entries are soft-deactivated, never hard-deleted.

Key columns: `id`, `school_id`, `class_level_id`, `subject_id`, `coefficient`, `is_required`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `level_subject_school_id_idx`
- `level_subject_class_level_id_idx`
- `level_subject_subject_id_idx`
- `level_subject_school_level_subject_unique` (one row per level + subject, soft-delete aware)
- `level_subject_coefficient_check` (`coefficient >= 1`)
- composite FKs `(school_id, class_level_id)` → `class_level(school_id, id)` and `(school_id, subject_id)` → `subject(school_id, id)`

### `subject_group`

School-defined subject groups / sections (roadmap §9.6), e.g. Matières littéraires, Matières scientifiques. Pure configuration: name (+ optional EN/AR), display order, active state.

Key columns: `id`, `school_id`, `name`, `name_en`, `name_ar`, `display_order`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `subject_group_school_id_idx`
- `subject_group_school_name_unique`
- `subject_group_display_order_check` (`display_order >= 1`)
- composite FK `(school_id, id)` → `school(school_id, id)`

### `subject_group_member`

Ordered membership of a subject group. Replacing membership is atomic: the array order sent by the client becomes the display order, and removed members are soft-deactivated.

Key columns: `id`, `school_id`, `subject_group_id`, `subject_id`, `display_order`, `is_active`, lifecycle metadata.

Indexes and constraints:

- `subject_group_member_school_id_idx`
- `subject_group_member_group_id_idx`
- `subject_group_member_subject_id_idx`
- `subject_group_member_group_subject_unique` (one member per group + subject, soft-delete aware)
- `subject_group_member_display_order_check` (`display_order >= 1`)
- composite FKs `(school_id, subject_group_id)` → `subject_group(school_id, id)` and `(school_id, subject_id)` → `subject(school_id, id)`

## Phase 5 Assessment Tables (assessment instances, student results)

### `assessment_instance`

One administered assessment per class-subject + term + assessment-type definition (roadmap §11.2) - Devoir 1, Devoir 2, Composition... The instance is always bound to the published grading policy resolved for the classroom's level scope and to a specific assessment-type definition of that policy; the label and numbering come from the pinned policy version, never from hard-coded constants.

Key columns: `id`, `school_id`, `class_subject_id`, `term_id`, `assessment_type_definition_id`, `grading_policy_id`, `instance_number`, `label`, `status` (`OPEN | CLOSED`), `created_by`, `closed_by`, `closed_at`, `close_reason`, lifecycle metadata.

Indexes and constraints:

- `assessment_instance_school_id_idx`, `assessment_instance_class_subject_id_idx`, `assessment_instance_term_id_idx`, `assessment_instance_assessment_type_definition_id_idx`
- `assessment_instance_type_number_unique` (one numbered slot per class-subject + term + assessment type, soft-delete aware; a soft delete frees the number for reuse)
- `assessment_instance_status_check` (`OPEN`/`CLOSED`), `assessment_instance_number_check` (`instance_number >= 1`)
- composite FKs `(school_id, class_subject_id)` → `class_subject(school_id, id)`, `(school_id, term_id)` → `term(school_id, id)`, `(school_id, assessment_type_definition_id)` → `assessment_type_definition(school_id, id)`, `(school_id, grading_policy_id)` → `grading_policy(school_id, id)`, `(school_id, created_by)` → `user(school_id, id)`

### `student_assessment_result`

One student's result for one assessment instance (roadmap §11.3). States are `GRADED | MISSING | ABSENT | EXCUSED | NOT_APPLICABLE`; only `GRADED` carries a value, and zero is a valid grade that never means missing (AGENTS.md §9.1) - enforced by a state/value coherence CHECK.

Key columns: `id`, `school_id`, `assessment_instance_id`, `student_id`, `state`, `result_hundredths` (integer hundredths, 0..2000 physical bound; the configured scale is enforced by the service), `entered_by`, `entered_at`, lifecycle metadata.

Indexes and constraints:

- `student_assessment_result_school_id_idx`, `student_assessment_result_assessment_instance_id_idx`, `student_assessment_result_student_id_idx`
- `student_assessment_result_instance_student_unique` (one active result per instance + student, soft-delete aware)
- `student_assessment_result_state_check`, `student_assessment_result_hundredths_check`, `student_assessment_result_state_value_check`
- composite FKs `(school_id, assessment_instance_id)` → `assessment_instance(school_id, id)`, `(school_id, student_id)` → `student(school_id, id)`, `(school_id, entered_by)` → `user(school_id, id)`

Optimistic concurrency is handled at the repository layer: updates compare `record_version` and return a conflict instead of overwriting a concurrent edit.

### `grade_submission`

Tracks a teacher's submission of grades for one class-subject + term (roadmap §11.7). The lifecycle is `DRAFT -> SUBMITTED`; once submitted, grade results for locked instances are read-only until a SchoolMaster reopens them.

Key columns: `id`, `school_id`, `class_subject_id`, `term_id`, `teacher_id` (nullable - SchoolMaster submissions may have no assigned teacher), `status` (`DRAFT | SUBMITTED`), `submitted_at`, `submitted_by`, `submission_notes`, `grading_policy_id`, lifecycle metadata.

Indexes and constraints:

- `grade_submission_school_id_idx`, `grade_submission_class_subject_id_idx`, `grade_submission_term_id_idx`, `grade_submission_teacher_id_idx`
- `grade_submission_class_subject_term_unique` (one submission per class-subject + term, soft-delete aware)
- `grade_submission_status_check` (`DRAFT`/`SUBMITTED`)
- composite FKs `(school_id, class_subject_id)` → `class_subject(school_id, id)`, `(school_id, term_id)` → `term(school_id, id)`, `(school_id, teacher_id)` → `teacher(school_id, id)`, `(school_id, submitted_by)` → `user(school_id, id)`, `(school_id, grading_policy_id)` → `grading_policy(school_id, id)`

## Migrations

SQLite migration files live in `packages/db/migrations/sqlite`.

`0001_aspiring_fixer.sql` is intentionally a table-rebuild migration for existing scaffold tables because SQLite cannot safely add several non-null timestamp columns or foreign-key changes with plain `ALTER TABLE`.

`0002_glorious_lizard.sql` adds the Phase 2.2 setup tables for terms, class levels and module visibility. It is additive and safe for non-empty databases that do not already violate the single-current-year invariant.

`0003_old_sumo.sql` adds the Phase 4 people tables (`student`, `teacher`, `guardian`, `student_guardian`) with strict tenant-local code uniqueness and composite tenant foreign keys. It is additive and safe for non-empty databases.

`0004_students_module.sql` widens the `school_module_config.module_name` CHECK to accept `STUDENTS` (hand-written table rebuild, since drizzle-kit does not emit CHECK constraints) and backfills an enabled `STUDENTS` row for every school that lacks one, so already-setup schools surface the students module too.

`0005_teachers_module.sql` follows the same pattern for `TEACHERS` (CHECK widening + per-school backfill), so already-setup schools surface the teachers module as well. The teacher `user_id` login link keeps its `ON DELETE RESTRICT` behavior, and teacher/student/guardian list repositories accept an optional `status` filter (`active` | `archived`) so archived people stay reachable.

`0006_import_batch.sql` adds the `import_batch` table that records each confirmed Excel import (kind, import identifier, filename, row counts) with a unique `(school_id, import_identifier)` index - the backbone of import idempotency (Phase 3.4). Import previews themselves are never persisted; they live in an in-memory store on the sidecar with a 30-minute TTL.

`0007_import_batch_guardians.sql` follows the `0006` rebuild pattern to accept the `GUARDIANS` import kind (Phase 4.3), preserving all rows and indexes so confirmed-import history stays auditable.

`0011_classes_import_kinds.sql` rebuilds `import_batch` so its `kind` CHECK accepts the three classes/curriculum import kinds (`SUBJECTS`, `CLASSROOMS`, `CLASS_SUBJECTS`, roadmap §9.4/§9.5), preserving all rows and indexes - confirmed-import history stays auditable for the new templates.

`0012_classes_module.sql` registers the `CLASSES` school module (roadmap §9.4/§9.5): it rebuilds `school_module_config` so the `module_name` CHECK accepts `CLASSES` and backfills an enabled `CLASSES` row for every school that lacks one, so already-setup schools surface the classes & curriculum module as well.

`0013_student_guardian_primary_index.sql` (originally `0008_noisy_mephisto.sql`) recreates the per-student primary-link unique index so it ignores soft-deleted links.

`0014_classes_data_model.sql` (originally `0009_gifted_kronos.sql`) adds the classes and curriculum data model (roadmap §9.4/§9.5 and §10.4): five new tenant-scoped tables with composite `(school_id, id)` foreign keys and partial unique indexes - `subject` (school catalogue with code, localized names, category), `classroom` (cohort/section within an academic year and class level, year-local code), `class_subject` (subject/coefficient/teacher assignment per classroom, required/optional policy), `class_enrollment` (student ↔ classroom for a year with a controlled status; the partial unique index enforces at most one `ACTIVE` enrollment per student/year), and `student_subject_enrollment` (explicit links to optional class-subjects). Domain CHECK constraints (subject category, coefficient ≥ 1, enrollment status, capacity ≥ 1) are enforced in both the migration and the source schema.

`0015_class_level_id_unique.sql` (originally `0010_slippery_mother_askani.sql`) adds the `(school_id, id)` unique index on `class_level` that SQLite requires for the composite tenant foreign keys from `classroom`.

These three were renumbered (`0008`/`0009`/`0010` → `0013`/`0014`/`0015`) because their original journal `when` timestamps were lower than migrations already applied on pre-existing databases; drizzle's migrator compares each journal entry against the last-applied `created_at` and would have permanently skipped them on such databases (fresh databases applied everything in order and were unaffected). The renumbering gives them later `when` timestamps so already-set-up databases receive the DDL on the next boot, while fresh databases still run every entry in order.

`0016_class_enrollment_consistency.sql` (CodeRabbit, PR 19) closes two Phase 4 enrolment integrity gaps: it enforces through BEFORE INSERT/UPDATE triggers that a `class_enrollment` row's `academic_year_id` always matches its classroom's academic year (SQLite cannot add composite foreign keys to an existing table), and it narrows `class_enrollment_school_classroom_student_unique` to `ACTIVE` rows only, so a transfer back to a previous classroom no longer collides with the retained `TRANSFERRED` history row.

`0017_configuration_module.sql` registers the `CONFIGURATION` school module (roadmap §9.1): it rebuilds `school_module_config` so the `module_name` CHECK accepts `CONFIGURATION` and backfills an enabled `CONFIGURATION` row for every school that lacks one, so already-setup schools surface the permanent Configuration area as well.

`0018_academic_year_status.sql` adds the academic-year lifecycle (roadmap §9.3): a `status` column (`DRAFT | ACTIVE | CLOSED`) with a CHECK, a partial unique index enforcing at most one ACTIVE year per school, and a backfill that marks the existing current year ACTIVE (and any other years CLOSED). All existing rows are preserved; the backfill is safe on non-empty databases.

`0019_structure_configuration.sql` adds the Phase 3 structure-configuration tables (roadmap §9.5/§9.6): `level_subject` (level-scope curriculum matrix with coefficient ≥ 1 CHECK and a soft-delete-aware per level+subject unique index), `subject_group` (school-defined groups with a school-scoped unique name) and `subject_group_member` (ordered, soft-delete-aware membership). All three are additive and safe for non-empty databases.

`0020_grading_policy.sql` adds the versioned grading-policy model (roadmap §9.7-§9.10): `grading_policy` (versioned header `DRAFT -> PUBLISHED -> SUPERSEDED` with scale/pass-threshold/precision/rounding), `assessment_type_definition` (`SINGLE | REPEATABLE` with min/max occurrences, required flag, teacher-instance-creation flag), `derived_result_definition` (V1 operation `MEAN`), `subject_result_definition` (exactly one weighted official subject result) with `subject_result_input` (weighted sources), `policy_scope` (school default -> level -> level + subject, shape-checked, one published policy per scope slot), and the versioned `appreciation_scale`/`appreciation_band` pair. Calculation-graph validity (acyclic, weights totaling 100%) is enforced by the pure domain at publish time.

`0022_grade_submission.sql` adds the grade-submission lifecycle table (roadmap §11.7): `grade_submission` with a `DRAFT | SUBMITTED` status, composite tenant foreign keys to `class_subject`, `term`, `teacher`, `user`, and `grading_policy`, a soft-delete-aware class-subject+term uniqueness index, and a nullable `teacher_id` (SchoolMaster submissions may have no assigned teacher). Additive and safe for non-empty databases.

`0021_assessment_results.sql` adds the Phase 5.1 assessment model (roadmap §11.0-§11.3): `assessment_instance` (one administered instance per class-subject + term + assessment-type definition, numbered within the type's occurrence window, bound to the resolved published policy, `OPEN | CLOSED` lifecycle with close metadata) and `student_assessment_result` (one row per student per instance with states `GRADED | MISSING | ABSENT | EXCUSED | NOT_APPLICABLE`; only `GRADED` carries a value - zero is a valid grade and never means missing - enforced by a state/value CHECK plus a physical 0..2000 hundredths bound). It also adds the `term_school_id_id_unique` composite index (required by the new tenant-scoped FK from `assessment_instance` to `term`) and registers the `GRADES` school module by rebuilding the `school_module_config` CHECK and backfilling an enabled `GRADES` row for every school that lacks one. Like 0017/0012/0004, it is a table-rebuild migration (SQLite cannot alter a CHECK constraint in place) and preserves all existing rows.

## Seed Policy

Foundation seed data is deterministic and idempotent. It uses synthetic demo schools only; real school or student data is forbidden in seeds and tests.

Demo credentials for the seeded schools (`NDS-DEMO`, `MND-DEMO`): school code `NDS-DEMO`, username `directeur`. The password must be provided via the `EDUTRACK_SEED_PASSWORD_HASH` environment variable during seeding as a **valid bcrypt hash with a cost factor of 12 or higher** (the app's `BCRYPT_COST`); a malformed hash or one below cost 12 fails seeding loudly rather than persisting a broken login. When the variable is unset or empty, the accounts remain locked and require administrator configuration before first login.

Run after applying the schema:

```bash
pnpm run db:seed
```
