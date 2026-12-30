# Phase 3 and Phase 5 Branch Audit

Date: 2026-08-22
Current branch inspected: `feature/phase-5-grades-rebuilt`
Related branches inspected:

- `feature/phase-3-configuration`
- `feature/phase-5-grades`
- `feature/phase-5-grades-rebuilt`

## Executive conclusion

Do not throw away the whole Phase 5 rebuilt branch.

The legacy Phase 5 branch should not be continued because it implements the old
single-result/submission-result direction that the accepted grading redesign
explicitly replaced. The rebuilt branch is the right foundation: it uses
assessment instances, per-student assessment results, configured policies, and a
submission lifecycle. The problem is that several phase-gate invariants are not
yet enforced consistently. That makes the branch unsafe to merge as-is, but it
is recoverable.

The strongest recommendation is:

1. Keep Phase 3 and the Phase 5 rebuilt model.
2. Treat `feature/phase-5-grades` as read-only reference material only.
3. Freeze new Phase 5 UI work until the security/data-integrity blockers below
   are fixed.
4. Stabilize the rebuilt branch in a short recovery pass instead of restarting.

## Progress scorecard

These percentages are audit estimates, not automated coverage numbers.

| Area                                           |                                                 Progress | Confidence                          | Audit judgment                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------: | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phase 3 configuration                          |                                                   80-85% | Medium-high                         | Broadly usable and worth keeping. Main remaining risks are policy immutability once used, documentation drift, and the scale contract mismatch.  |
| Phase 5 legacy branch                          | 20-30% as usable product, 30-40% as salvageable patterns | Low for merge, medium for reference | Do not merge or continue. It uses the superseded model and includes premature transcript work. Salvage selected authorization and UX ideas only. |
| Phase 5 rebuilt branch, committed shape        |                                                   55-65% | Medium                              | Correct model direction, good amount of API/UI/domain work, but missing key enforcement.                                                         |
| Phase 5 rebuilt branch, current dirty worktree |     65-70% feature presence, 40-50% production readiness | Medium                              | Validation/reopen UI and API work are present, but blockers make it unsafe until stabilized.                                                     |

## Branch topology

- `feature/phase-5-grades` and `feature/phase-5-grades-rebuilt` both fork from
  `feature/phase-4-classes`.
- `feature/phase-3-configuration` is contained in the current rebuilt branch.
- `feature/phase-5-grades` changes about 118 files with about 15.8k insertions.
- `feature/phase-5-grades-rebuilt` changes about 191 files with about 35.2k
  insertions and 3.5k deletions from Phase 4.
- The current rebuilt worktree is dirty and includes uncommitted Phase 5 files,
  including an untracked validation dashboard and an untracked migration:
  `packages/db/migrations/sqlite/0023_fix_teacher_can_create_instances.sql`.

## Critical and high findings

### P5-R-01: Teachers can access unassigned grade scopes

Severity: Critical
Location:

- `apps/api/src/modules/grades/grade-context.service.ts:38`
- `apps/api/src/modules/grades/assessment-instances.service.ts:58`
- `apps/api/src/modules/grades/assessment-instances.service.ts:90`
- `apps/api/src/modules/grades/student-results.service.ts:50`
- `apps/api/src/modules/grades/student-results.service.ts:119`
- `apps/api/src/modules/grades/submissions.service.ts:55`
- `apps/api/src/modules/grades/submissions.service.ts:117`
- `apps/api/src/test/grades.routes.test.ts:436`
- `docs/sms.md:109`
- `docs/sms.md:418`

Evidence:

- The rebuilt grade services mostly check role permissions with
  `can(actor.role, 'grades.entry')`.
- The services do not consistently resolve the teacher record for the actor and
  compare it to `class_subject.teacher_id`.
- The grade route tests allow a teacher to read grade context while the fixture
  class-subject has `teacherId: null`.
- The product spec says a teacher sees and edits only assigned class-subjects.

Impact:

- A teacher with the right role can potentially list, create, save, and submit
  grades for another teacher's class-subject in the same school.
- This is a same-tenant authorization bypass that can corrupt official academic
  records.

Root cause:

- Phase 5 rebuilt implemented role gates before scope/assignment gates.

Recommended fix:

- Add a shared grade access helper/service used by grade context, assessment
  instances, student results, and submissions.
- SchoolMaster may access same-school grade scopes.
- Teacher must have a teacher profile linked to `actor.id`, and that teacher ID
  must match the target `class_subject.teacher_id`.
- Reject unassigned class-subjects for teacher flows.
- Add two-teacher tests for list, create instance, save result, and submit.

Priority: P0 before any Phase 5 merge.

### P5-R-02: Grade submissions do not pin the grading policy version

Severity: Critical
Location:

- `packages/db/src/schema.sqlite.ts:1231`
- `packages/db/migrations/sqlite/0022_grade_submission.sql`
- `apps/api/src/modules/grades/submissions.service.ts:50`
- `apps/api/src/modules/grades/submissions.service.ts:325`
- `apps/api/src/modules/grades/grade-context.service.ts:44`
- `packages/db/src/repositories/assessment-instance.repository.ts:80`
- `docs/sms.md:405`
- `docs/database/schema.md:266`

Evidence:

- `assessment_instance` has `grading_policy_id`, but `grade_submission` does not.
- `docs/sms.md` says a grade submission represents a term/class-subject result
  set under a pinned policy version.
- `docs/database/schema.md` also documents `grading_policy_id` on
  `grade_submission`, but the actual schema and migration do not include it.
- Services resolve the currently published policy dynamically during context and
  submission checks.
- `listForClassSubjectTerm` returns instances for a class-subject and term
  without filtering by grading policy.

Impact:

- If policy scopes change after grade entry begins, existing submissions can be
  evaluated against a different policy than the one used to create instances.
- Instances from different policy versions can be mixed into one context or
  completeness check.
- Official calculations can become non-reproducible.

Root cause:

- The rebuilt model pins policy on assessment instances but not on the
  submission aggregate that owns the lifecycle.

Recommended fix:

- Add `grading_policy_id` to `grade_submission`.
- Resolve and pin the published policy in `getOrCreate`.
- Filter or reject assessment instances whose `grading_policy_id` does not match
  the submission policy.
- Make policy scope edits impossible for a policy version that is already used by
  an assessment instance or grade submission.
- Add tests where a policy scope changes after instance creation; old
  submissions must remain pinned to the old policy.

Priority: P0 before any Phase 5 merge.

### P5-R-03: Closed required assessment instances can bypass completeness

Severity: Critical
Location:

- `packages/domain/src/completeness.ts:158`
- `packages/db/src/repositories/assessment-instance.repository.ts:80`
- `packages/db/src/repositories/assessment-instance.repository.ts:119`
- `apps/api/src/modules/grades/assessment-instances.service.ts:182`

Evidence:

- `evaluateCompleteness` skips instances with `status === 'CLOSED'`.
- The repository still lists closed instances as live because it filters only
  `deleted_at`.
- Occurrence counting includes live closed instances.
- Closing an empty required instance can therefore satisfy occurrence count
  while requiring no per-student results.

Impact:

- A teacher can create a required assessment instance, close it empty, and
  potentially submit an incomplete grade set.
- This directly risks incorrect transcripts and rankings later.

Root cause:

- The rebuilt branch has not clearly defined whether `CLOSED` means locked,
  cancelled, excluded, or soft-removed.

Recommended fix:

- Choose one semantic:
  - If `CLOSED` means locked, keep it in completeness and require all expected
    rows.
  - If it means cancelled/excluded, do not count it toward min/max occurrences,
    require a reason, audit it, and show it separately.
- Add tests for required single closed empty, repeatable min count with closed
  empty instances, and closed instances with existing marks.

Priority: P0 before validation/finalization work.

### P5-R-04: Returned and reopened submissions cannot actually be edited

Severity: High
Location:

- `apps/api/src/modules/grades/student-results.service.ts:160`
- `apps/api/src/modules/grades/submissions.service.ts:139`
- `apps/api/src/modules/grades/submissions.service.ts:154`
- `apps/web/src/modules/grades/GradeEntryGrid.tsx:82`

Evidence:

- `SubmissionsService.submit` accepts `DRAFT`, `RETURNED`, and `REOPENED`.
- The grade grid treats returned/reopened states as editable.
- `StudentResultsService.save` rejects every submission status except `DRAFT`.

Impact:

- SchoolMaster can return or reopen a submission, but the teacher cannot save
  corrections afterward.
- Phase 5.8-5.10 validation workflow is functionally broken.

Root cause:

- The lock rule was not updated when returned/reopened lifecycle states were
  added.

Recommended fix:

- Allow saves for `DRAFT`, `RETURNED`, and `REOPENED`.
- Keep `SUBMITTED` and `VALIDATED` read-only.
- Add API and component regression tests for returned and reopened edits.

Priority: P0 for the current uncommitted validation/reopen work.

### P5-R-05: Migration `0023` is untracked and not in the journal

Severity: High
Location:

- `packages/db/migrations/sqlite/0023_fix_teacher_can_create_instances.sql`
- `packages/db/migrations/sqlite/meta/_journal.json:142`
- `packages/db/src/test/database-foundation.test.ts:618`
- `packages/db/src/test/database-foundation.test.ts:828`

Evidence:

- The migration SQL file exists but is untracked.
- `_journal.json` stops at `0022_grade_submission`.
- `pnpm --filter @edutrack/db run test` fails journal integrity because SQL files
  and journal entries do not match.
- The same test run also fails a migration replay path with
  `no such table: assessment_type_definition`, because the ad hoc migration is
  applied in a path where the target table is not yet present.

Impact:

- Fresh or non-empty database migration validation is currently broken.
- The Phase 5 branch cannot pass database foundation tests.

Root cause:

- A manual migration was added outside the normal journaled migration flow.

Recommended fix:

- Either regenerate/add the journal metadata for `0023`, or fold the data fix
  into the correct earlier migration before it is shared.
- Make the migration idempotent and ordered after `0020_grading_policy`.
- Re-run database foundation tests.

Priority: P0 before sharing the branch.

### P5-R-06: Grading scale allows `/100` policies, but stored results cap at `/20`

Severity: High
Location:

- `packages/shared/src/grading.ts:45`
- `packages/shared/src/grading.ts:86`
- `packages/shared/src/grades.ts:93`
- `packages/db/migrations/sqlite/0020_grading_policy.sql:37`
- `packages/db/migrations/sqlite/0021_assessment_results.sql:106`
- `packages/db/src/schema.sqlite.ts:1196`

Evidence:

- Grading policies and assessment type definitions accept `scaleMax` up to 100.
- `student_assessment_result.result_hundredths` is constrained to `<= 2000`.
- The transport schema also caps `resultHundredths` at 2000.

Impact:

- A school can publish a `/100` policy, but grades above 20 cannot be saved.
- This violates the "no implicit /20 scheme" rule unless the product
  deliberately limits V1 to `/20`.

Root cause:

- Configuration flexibility and persistence constraints are not aligned.

Recommended fix:

- Pick the V1 contract explicitly:
  - Conservative option: restrict `scaleMax` to 20 everywhere and document that
    V1 supports `/20` only.
  - Flexible option: migrate result constraints and schemas to support the
    configured maximum, with explicit upper physical bounds.
- Add tests for the chosen boundary.

Priority: P1, but decide before more schools/config UI are built on top.

## Medium findings

### P5-R-07: Optimistic concurrency is optional on existing grade rows

Severity: Medium
Location:

- `packages/db/src/repositories/student-assessment-result.repository.ts:14`
- `packages/db/src/repositories/student-assessment-result.repository.ts:124`
- `apps/api/src/modules/grades/student-results.service.ts:185`
- `packages/shared/src/grades.ts:89`

Evidence:

- The repository comment says expected record version is required when updating.
- The repository only checks it when provided.
- The service passes `expectedRecordVersion` only when the client sends
  `recordVersion`.
- The shared schema makes `recordVersion` optional.

Impact:

- Stale clients can overwrite grade edits without detecting a conflict.

Root cause:

- The API accepts a convenience update path that bypasses the intended
  concurrency control.

Recommended fix:

- Require `recordVersion` when updating an existing result row.
- Return a clear conflict error when it is missing or stale.
- Add a stale-write regression test.

Priority: P1.

### P5-R-08: Save accepts out-of-scale marks until submission

Severity: Medium
Location:

- `apps/api/src/modules/grades/student-results.service.ts:119`
- `packages/domain/src/calculations.ts:97`
- `apps/api/src/modules/grades/submissions.service.ts:325`

Evidence:

- `outOfRangeMarks` exists and is used during submission completeness checks.
- Individual save does not validate the mark against the resolved assessment
  type or policy scale.

Impact:

- Users can save invalid marks and only discover the problem later at submit
  time.
- This creates poor row-level feedback and more correction work.

Root cause:

- Row validation and aggregate submission validation are not sharing the same
  scale check.

Recommended fix:

- Validate each `GRADED` save against the instance assessment type scale.
- Keep aggregate validation as a second safety net.

Priority: P1.

### P5-R-09: Validation dashboard has hardcoded user-visible French strings

Severity: Medium
Location:

- `apps/web/src/modules/grades/ValidationDashboard.tsx`

Evidence:

- The untracked validation dashboard defines visible status labels in a local
  `STATUS_LABELS` object.
- The project rule requires user-visible text to use i18n keys.

Impact:

- French-first text may work, but Arabic/English localization and RTL support
  will drift.

Root cause:

- The dashboard was added before localization cleanup.

Recommended fix:

- Move all labels, action text, modal text, and error messages into
  `apps/web/src/i18n/fr.ts`, `en.ts`, and `ar.ts`.
- Add component assertions for key labels.

Priority: P1 before committing the dashboard.

### P5-R-10: SchoolMaster validation dashboard is potentially chatty and may show stale class-subjects

Severity: Medium
Location:

- `apps/api/src/modules/grades/submissions.service.ts:306`

Evidence:

- `listForSchoolMaster` loops through class-subjects, enrollments, instances,
  and results.
- It does per-instance result reads.
- The class-subject query is not clearly constrained to the selected term's
  academic year.

Impact:

- The dashboard can become slow as schools grow.
- It may include class-subjects from the wrong academic year if old class data is
  still active.

Root cause:

- The first validation dashboard implementation favors simple service loops over
  a term/year-scoped repository query.

Recommended fix:

- Add a repository method for validation summaries scoped by school, term, and
  academic year.
- Batch load counts instead of one result query per instance.
- Add a test with two academic years.

Priority: P2 unless performance or stale-row behavior appears in testing.

### P5-R-11: Documentation says the rebuilt guarantees are present when code does not yet enforce them

Severity: Medium
Location:

- `docs/phase-5.1-plan.md:173`
- `docs/database/schema.md:266`
- `docs/database/schema.md:315`
- `docs/SchoolMS_Roadmap.md`

Evidence:

- `docs/phase-5.1-plan.md` says grade context includes teacher assignment
  checks, but the current services do not enforce them.
- `docs/database/schema.md` documents `grading_policy_id` on `grade_submission`,
  but the actual schema and migration do not include it.
- The roadmap still marks Phase 5.8-5.11 unchecked while the working tree has
  uncommitted validation/reopen code.

Impact:

- Future work may trust guarantees that are not actually true.
- Audits become harder because docs and code disagree.

Root cause:

- The implementation evolved faster than the documentation was reconciled.

Recommended fix:

- Update docs after the P0 fixes, not before.
- Make the phase checklist reflect only verified behavior.

Priority: P1.

### P5-R-12: Validation lifecycle transitions are not consistently idempotent

Severity: Medium
Location:

- `apps/api/src/modules/grades/submissions.service.ts:132`
- `apps/api/src/modules/grades/submissions.service.ts:184`
- `apps/api/src/modules/grades/submissions.service.ts:226`
- `apps/api/src/modules/grades/submissions.service.ts:264`

Evidence:

- Submit is mostly idempotent for an already submitted row.
- Return, validate, and reopen reject repeat calls once the status changes.

Impact:

- Retried validation actions can produce conflict errors even when the desired
  final state already exists.
- This is less severe than grade-entry idempotency, but it matters for offline
  retry semantics.

Root cause:

- Lifecycle actions were implemented as strict state transitions rather than
  idempotent commands.

Recommended fix:

- Decide which commands must be idempotent in V1.
- If validation actions are retried from an offline queue later, make them
  idempotent using command IDs or expected versions.

Priority: P2.

## Phase 3 assessment

Phase 3 is not the source of the current anxiety. It appears to be a solid base
and should be kept.

What is working well:

- The accepted neutral grading model exists: grading policies, assessment type
  definitions, derived results, subject result definitions, scopes, and
  appreciation scales.
- Policy validation lives in domain/shared layers rather than being hardcoded in
  UI components.
- The roadmap marks Phase 3 complete, and the branch has substantial API,
  repository, and UI coverage.

Remaining Phase 3 risks:

- Published policy scopes can still be changed without checking whether that
  policy version is already used by assessment instances/submissions.
- The `/100` configuration versus `/20` stored result cap must be resolved.
- Documentation should be reconciled after the Phase 5 pinning fix.

Advice:

- Do not redo Phase 3.
- Add the missing "policy version in use is immutable" enforcement as part of
  Phase 5 stabilization, because Phase 5 is where policies become operationally
  used.

## Phase 5 legacy branch assessment

The legacy branch should be retired as an implementation path.

Reasons:

- It predates the accepted neutral grading redesign.
- It contains old submission-result concepts that are explicitly superseded by
  assessment instances and student assessment results.
- It includes premature transcript/final-result work that belongs to Phase 6.

Useful pieces to salvage:

- The old branch had the right instinct around teacher assignment checks in the
  grade-entry service.
- Some autosave, dirty-state, and validation workflow ideas may be reused after
  adapting them to the rebuilt model.
- Some tests can be translated into the new assessment-instance vocabulary.

Do not cherry-pick large files from the legacy branch. Translate only specific
patterns after the rebuilt invariants are fixed.

## Recommended recovery plan

### Step 1: Stabilize branch hygiene

- Stop adding new Phase 5 UI until P0 invariants are fixed.
- Commit or shelve a checkpoint of the current work before risky edits.
- Register or remove the untracked `0023` migration properly.
- Keep the validation dashboard uncommitted until i18n and workflow bugs are
  addressed.

### Step 2: Fix the P0 invariants

1. Add shared teacher assignment enforcement.
2. Add `grading_policy_id` to `grade_submission` and pin submissions.
3. Filter/assert assessment instances by pinned submission policy.
4. Define and test `CLOSED` instance semantics.
5. Allow edits in `RETURNED` and `REOPENED` states.

### Step 3: Expand regression tests

Add API/domain/database tests for:

- Teacher A cannot read/save/submit Teacher B's class-subject.
- Teacher cannot access unassigned class-subjects.
- SchoolMaster can validate same-school submissions only.
- Policy changes do not affect existing submissions.
- Closed required assessments cannot satisfy completeness incorrectly.
- Returned and reopened submissions accept corrections.
- Stale record versions are rejected.
- Two schools with different policies remain isolated.

### Step 4: Reconcile docs and roadmap

- Update `docs/database/schema.md` after the actual schema is fixed.
- Update `docs/phase-5.1-plan.md` so it describes implemented guarantees only.
- Mark roadmap checkboxes only after the test suite proves the behavior.

### Step 5: Continue Phase 5 UI only after the service layer is safe

- Localize all validation dashboard text.
- Keep grade-entry keyboard/recovery tests.
- Add validation-dashboard tests for empty, loading, error, returned, validated,
  and reopened states.

## Definition of recovered Phase 5

Phase 5 should not be considered recovered until all of these are true:

- A teacher cannot access any unassigned class-subject.
- A grade submission pins one grading policy version.
- Assessment instances cannot be mixed across policy versions.
- Returned/reopened submissions are editable, submitted/validated ones are not.
- Closed assessment semantics are explicit and tested.
- The database migration suite passes.
- Grade API route tests include assignment, policy pinning, and lifecycle
  regressions.
- Grade UI tests cover editable/locked states and localized visible strings.
- Roadmap and database docs match the actual schema.

## Verification performed during this audit

Initial package-manager notes:

- `pnpm` was not on PATH in PowerShell.
- `corepack pnpm --version` succeeded with version `10.33.2` after allowing
  Corepack to read its local pnpm cache.

Commands run:

- `corepack pnpm --filter @edutrack/domain run test` passed:
  2 test files, 25 tests.
- `corepack pnpm --filter @edutrack/db run test` failed:
  16 files passed, 1 file failed, 132 tests passed, 2 tests failed.
  The failures are migration replay/journal failures caused by the unregistered
  `0023_fix_teacher_can_create_instances.sql` file.
- `corepack pnpm --filter @edutrack/api run test -- src/test/grades.routes.test.ts`
  passed but ran the broader API suite:
  15 files, 170 tests.
- `corepack pnpm --filter @edutrack/api exec vitest run src/test/grades.routes.test.ts --config vitest.config.ts`
  passed:
  1 file, 20 tests.
- `corepack pnpm --filter @edutrack/web run test -- src/test/grades/GradeEntryGrid.test.tsx`
  failed because the script-style invocation started broader web tests and
  Vitest workers timed out.
- `corepack pnpm --filter @edutrack/web exec vitest run src/test/grades/GradeEntryGrid.test.tsx --config vite.config.ts`
  passed:
  1 file, 6 tests.
- `corepack pnpm run typecheck` passed.

## Not verified

- Full lint was not run.
- Full production build was not run.
- Playwright/end-to-end tests were not run.
- No manual browser check was performed.
- No destructive branch reset, branch switch, or cleanup command was run.

## Final advice

Your instinct that Phase 5 feels out of control is understandable, but the audit
does not support deleting everything and starting from zero. The rebuilt branch
has the right architecture; it is missing a handful of non-negotiable locks.

The sane path is a recovery pass:

- Retire the legacy branch.
- Keep Phase 3.
- Keep Phase 5 rebuilt.
- Fix the P0 invariants before adding any more UI.
- Only discard the newest uncommitted validation dashboard work if it slows down
  stabilization.

That gives you a controlled path forward without losing the good rebuilt work.
