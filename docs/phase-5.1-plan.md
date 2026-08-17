# Phase 5.1 - Assessment Data Model, Policy Resolution and Access (Plan)

**Branch:** `feature/phase-5-grades-rebuilt`
**Roadmap:** §11.0–§11.3 (+ §8.1 access module port, + Phase 4 gate 10.6 bridge)
**Canonical design:** `docs/academic/Academic_Configuration_Grading_Redesign.md`
**Issue:** #20 (Phase 5.1), #21 (access module, completed under former §11.2), #18 (Phase 4.7 gate)
**Status:** Implementation plan - one commit per file, no push, all checks green.

This phase replaces the legacy single-result grade model (old `submission_result`
on `feature/phase-5-grades`) with the neutral assessment-instance +
student-assessment-result model resolved against a published grading policy.
The access/permissions module proven on the legacy branch (§8.1) is ported here
so every grade action is permission-gated from the start.

---

## 1. Scope (roadmap checklist)

| Roadmap item                                                                               | What we build here                                                                                                                    | Where                     |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 11.0 Legacy rollback: remove single-result source of truth                                 | `submission_result` never lands on this branch; assessment_instance + student_assessment_result are the one target source of truth    | db migration, docs        |
| 11.0 Document migration/reconciliation; reuse proven patterns                              | Reconcile the old single-result schema decision; port permissions catalog + `can()` + teacher scope from the legacy branch            | docs, shared, domain, api |
| 11.1 Grade context and policy resolution                                                   | `GET /grades/context` - authorize teacher, resolve roster, resolve pinned published policy, expose assessment definitions + instances | api, shared               |
| 11.1 Unconfigured scope blocked with actionable French message                             | `GRADE_ENTRY_NOT_CONFIGURED` error listing the missing requirement                                                                    | api                       |
| 11.2 Assessment instance management                                                        | `POST /grades/instances` - repeatable min/max (2-6), single rules, ordering, lifecycle, audit once marks exist                        | api, domain, db           |
| 11.3 Student assessment-result persistence                                                 | Per-student per-instance results, states GRADED/MISSING/ABSENT/EXCUSED/NOT_APPLICABLE, zero != missing, optimistic concurrency        | api, domain, db           |
| Phase 4 gate 10.6 (bridge): grade-entry contexts generated from configuration + operations | The 11.1 context endpoint is exactly this deliverable; closes issue #18's last checkbox                                               | api, docs                 |

**Explicitly out of scope (later Phase 5 sections):** dynamic grid UI (11.4), shared
calculation engine (11.5), completeness engine (11.6), teacher submission lifecycle
(11.7), SchoolMaster validation dashboard (11.8-11.11). Those build on this data model.

---

## 2. Data model

Two new tables + the module row. Migration number: `0021_assessment_results.sql`
(schema versioning continues the `00XX` SQLite sequence).

### 2.1 `assessment_instance`

Per class-subject, per term, per assessment-type definition. A repeatable type
produces N numbered instances (Devoir 1..N); a SINGLE type produces exactly one.

```sql
CREATE TABLE assessment_instance (
  id                    TEXT PRIMARY KEY NOT NULL,
  school_id             TEXT NOT NULL,
  class_subject_id      TEXT NOT NULL,
  term_id               TEXT NOT NULL,
  assessment_type_definition_id TEXT NOT NULL,  -- from the pinned published policy
  grading_policy_id     TEXT NOT NULL,          -- the pinned PUBLISHED version snapshot
  instance_number       INTEGER NOT NULL,       -- 1-based within (class_subject, term, type)
  label                 TEXT NOT NULL,          -- e.g. 'Devoir 1'
  status                TEXT NOT NULL DEFAULT 'OPEN',  -- OPEN | CLOSED
  created_by            TEXT,
  closed_by             TEXT,
  closed_at             TEXT,
  close_reason          TEXT,
  created_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  record_version        INTEGER NOT NULL DEFAULT 1,
  deleted_at            TEXT,
  CONSTRAINT assessment_instance_school_id_id_unique UNIQUE (school_id, id),
  CONSTRAINT assessment_instance_type_number_unique
    UNIQUE (school_id, class_subject_id, term_id, assessment_type_definition_id, instance_number)
    WHERE deleted_at IS NULL,
  CONSTRAINT assessment_instance_status_check CHECK (status IN ('OPEN', 'CLOSED')),
  CONSTRAINT assessment_instance_number_check CHECK (instance_number >= 1),
  FOREIGN KEY (school_id, class_subject_id) REFERENCES class_subject (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, term_id) REFERENCES term (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, assessment_type_definition_id)
    REFERENCES assessment_type_definition (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, grading_policy_id) REFERENCES grading_policy (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, created_by) REFERENCES user (school_id, id) ON DELETE RESTRICT
);
```

### 2.2 `student_assessment_result`

Per student, per instance. `result_hundredths` is NULL when the state is not
GRADED; zero is a real stored grade and never means missing.

```sql
CREATE TABLE student_assessment_result (
  id                    TEXT PRIMARY KEY NOT NULL,
  school_id             TEXT NOT NULL,
  assessment_instance_id TEXT NOT NULL,
  student_id            TEXT NOT NULL,
  state                 TEXT NOT NULL DEFAULT 'MISSING',  -- GRADED|MISSING|ABSENT|EXCUSED|NOT_APPLICABLE
  result_hundredths     INTEGER,             -- NULL unless state = GRADED; 0 is valid
  entered_by            TEXT,
  entered_at            TEXT,
  created_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  record_version        INTEGER NOT NULL DEFAULT 1,
  deleted_at            TEXT,
  CONSTRAINT student_assessment_result_school_id_id_unique UNIQUE (school_id, id),
  CONSTRAINT student_assessment_result_instance_student_unique
    UNIQUE (school_id, assessment_instance_id, student_id) WHERE deleted_at IS NULL,
  CONSTRAINT student_assessment_result_state_check
    CHECK (state IN ('GRADED','MISSING','ABSENT','EXCUSED','NOT_APPLICABLE')),
  -- Physical upper bound: never below zero; the configured scale is enforced
  -- by the service (policy scale * 100), the DB keeps a generous 2000 (20.00)
  -- hard cap mirroring the legacy bound until Phase 6 formalizes scale checks.
  CONSTRAINT student_assessment_result_hundredths_check
    CHECK (result_hundredths IS NULL OR (result_hundredths >= 0 AND result_hundredths <= 2000)),
  CONSTRAINT student_assessment_result_state_value_check
    CHECK ((state = 'GRADED' AND result_hundredths IS NOT NULL)
        OR (state <> 'GRADED' AND result_hundredths IS NULL)),
  FOREIGN KEY (school_id, assessment_instance_id)
    REFERENCES assessment_instance (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, student_id) REFERENCES student (school_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (school_id, entered_by) REFERENCES user (school_id, id) ON DELETE RESTRICT
);
```

### 2.3 Module + migration notes

- `school_module_config.module_name` CHECK gains `'GRADES'`; backfill an enabled
  `GRADES` row per school (pattern of migrations 0012/0017).
- `ABSENT`/`EXCUSED` average semantics stay **undecided** per AGENTS.md §9.1:
  this phase persists them, never computes with them.
- Rollback: a single `DROP TABLE` migration is safe because nothing in this
  phase writes official transcript data.

---

## 3. Shared catalog (`packages/shared/src/grades.ts`)

```ts
export const ASSESSMENT_INSTANCE_STATUSES = ['OPEN', 'CLOSED'] as const;
export const STUDENT_RESULT_STATES = [
  'GRADED',
  'MISSING',
  'ABSENT',
  'EXCUSED',
  'NOT_APPLICABLE',
] as const;

// createInstanceRequestSchema: { classSubjectId, termId, assessmentTypeDefinitionId }
// createInstanceResponseSchema: { instance: AssessmentInstanceView }
// listInstancesQuerySchema: { classSubjectId, termId }
// saveResultRequestSchema: { results: [{ instanceId, studentId, state, resultHundredths, recordVersion? }] }
// gradeContextQuerySchema: { classroomId, subjectId, termId }
// gradeContextResponseSchema: { classroom, subject, policy (resolved detail), assessmentTypes, instances, roster, readiness }
```

Plus the ported `permissions.ts` catalog (`Permission`, `ROLE_PERMISSIONS`,
`permissionsResponseSchema`) copied from the legacy branch unchanged except
namespace references.

---

## 4. Domain (`packages/domain/src/assessment.ts`) - pure, tested

- `ASSESSMENT_MIN_MAX` rules: `canCreateInstance(type, existingCount)` -
  repeatable respects `minOccurrences <= nextNumber <= maxOccurrences`; single
  allows only one.
- `parseResultState(value)` normalization.
- `nextInstanceLabel(typeName, number)` -> 'Devoir 1' style labels.
- `canCloseInstance(status, hasMarks)` - closing with marks requires a reason.
- Zero-vs-missing guard: `isValidResultRow(state, hundredths)` rejects
  GRADED-without-value and non-GRADED-with-value.

---

## 5. API (`apps/api/src/modules/grades/`)

- `grades.routes.ts` - versioned `/grades/context`, `/grades/instances`,
  `/grades/results` under the auth plugin.
- `grades.controller.ts` - transport only; parses schemas, calls services.
- `grade-context.service.ts` - permission gate, teacher assignment check
  (classSubject.teacherId = actor's teacher record), roster from
  `class_enrollment` (ACTIVE, year), policy via `resolvePolicyScope` on
  published policies, definitions + instances, readiness flags.
- `instances.service.ts` - create (validates policy + min/max + single rule),
  close (audit + reason once marks exist), list.
- `results.service.ts` - upsert rows with optimistic concurrency, audit
  `GRADE_RESULT_SAVED`, reject stale versions (409).
- `grades.errors.ts` - `GRADE_ENTRY_NOT_CONFIGURED`, `GRADE_INSTANCE_LIMIT`,
  `GRADE_INSTANCE_CLOSED`, `GRADE_RESULT_STALE`, `GRADE_RESULT_INVALID`,
  `GRADE_NOT_ASSIGNED`, `GRADES_FORBIDDEN` - all French-first, stable codes.
- `access/` port: `permissions.service.ts`, `access.controller.ts`,
  `access.routes.ts`, `access.errors.ts` - `GET /access/permissions`.

---

## 6. Web

Out of scope for 5.1 (grid UI is 11.4). Only the shell nav gating uses
`GET /access/permissions` (already built on the legacy branch - ported).

---

## 7. Tests

- Domain: min/max enforcement, single-rule, label generation, state/value guard.
- DB: instance unique (type, term, number), tenant isolation, result state CHECK,
  zero-persists, stale-version repo helper.
- API routes: teacher auth + assignment, unconfigured scope blocked with
  actionable message, instance creation limits, cross-school isolation
  (two schools), optimistic concurrency 409, audit events.

---

## 8. Pending Phase 4 items closed here

- Roadmap §10.5: roster + grade-entry contexts resolve deterministically from
  configured curriculum + assignments - delivered by `/grades/context`.
- Roadmap §10.6: grade-entry contexts generated from configuration + operations
  - delivered by the same endpoint; issue #18 last checkbox.

---

## 9. Definition of done (this phase)

- `submission_result` absent from the branch; assessment_instance +
  student_assessment_result are the single source of truth.
- Permissions module ported and enforced on every grade action.
- `/grades/context` resolves roster + pinned policy + instances and blocks
  unconfigured scopes with an actionable French message.
- Instances enforce repeatable min/max and single rules; results persist states
  with zero != missing and optimistic concurrency; audit on close and save.
- Domain/DB/API tests green; two-school isolation proven; lint, typecheck,
  format, full unit suite pass.
