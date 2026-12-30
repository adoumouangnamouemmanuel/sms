import type Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  openEduTrackDatabase,
  seedFoundation,
  type EduTrackDatabase,
  type EduTrackDatabaseConnection,
} from '@edutrack/db';
import type {
  AssessmentInstanceView,
  AuthTokenResponse,
  GradeContextResponse,
  GradingPolicyDetailResponse,
  StudentAssessmentResultView,
  SubmissionView,
} from '@edutrack/shared';
import { buildServer } from '../server.js';
import { hashPassword } from '../modules/auth/index.js';

const migrationsDir = fileURLToPath(
  new URL('../../../../packages/db/migrations/sqlite/', import.meta.url)
);
const firstSchoolId = '00000000-0000-4000-8000-000000000101';
const schoolMasterId = '00000000-0000-4000-8000-000000000201';
const correctPassword = 'correct-password';
const accessTokenSecret = 'phase-5-grades-test-secret-with-local-only-scope';
const fixedNow = () => new Date('2026-08-15T10:00:00.000Z');

const academicYearId = '00000000-0000-4000-8000-00000000b001';
const termOneId = '00000000-0000-4000-8000-00000000b011';
const levelSixId = '00000000-0000-4000-8000-00000000b101';
const levelThreeId = '00000000-0000-4000-8000-00000000b102';
const studentOneId = '00000000-0000-4000-8000-00000000b201';
const studentTwoId = '00000000-0000-4000-8000-00000000b202';
const studentThreeId = '00000000-0000-4000-8000-00000000b203';
const classroomSixA = '00000000-0000-4000-8000-00000000b401';
const classroomThreeA = '00000000-0000-4000-8000-00000000b402';
const subjectMathId = '00000000-0000-4000-8000-00000000b501';
const subjectFrenchId = '00000000-0000-4000-8000-00000000b502';
const classSubjectMath = '00000000-0000-4000-8000-00000000b601';
const classSubjectFrench = '00000000-0000-4000-8000-00000000b602';
const classSubjectThreeMath = '00000000-0000-4000-8000-00000000b603';

let passwordHash: string;

describe('grades routes (Phase 5.1)', () => {
  let sqlite: Database.Database;
  let db: EduTrackDatabase;
  let connection: EduTrackDatabaseConnection;
  let server: ReturnType<typeof buildServer>;

  beforeAll(async () => {
    passwordHash = await hashPassword(correctPassword);
  });

  beforeEach(() => {
    connection = openEduTrackDatabase(':memory:');
    sqlite = connection.sqlite;
    sqlite.pragma('foreign_keys = ON');
    applyAllMigrations(sqlite);
    db = connection.db;
    seedFoundation(db);
    seedGradesFixture(sqlite);
    server = buildServer({
      databaseStatus: {
        sqlitePath: ':memory:',
        migrated: true,
        migrationId: 'deployment-probe-0001',
      },
      database: db,
      logger: false,
      auth: {
        accessTokenSecret,
        now: fixedNow,
      },
      security: {
        allowedOrigins: ['tauri://localhost'],
      },
    });
  });

  afterEach(async () => {
    await server.close();
    connection.close();
  });

  afterAll(() => {
    passwordHash = '';
  });

  // -------------------------------------------------------------------------
  // Grade context (roadmap §11.1, gate 10.6)
  // -------------------------------------------------------------------------

  it('resolves the grade context with roster, policy and assessment types', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    await publishSchoolDefaultPolicy(accessToken);

    const response = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomSixA}&subjectId=${subjectMathId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    expect(response.statusCode).toBe(200);
    const body = readJson(response) as ApiSuccess<GradeContextResponse>;
    expect(body.data).toMatchObject({
      classSubjectId: classSubjectMath,
      coefficient: 4,
      isRequired: true,
      configured: true,
      policy: {
        name: 'Devoirs + Composition',
        scaleMax: 20,
        passThreshold: 1000,
        matchedScope: 'SCHOOL_DEFAULT',
      },
    });
    expect(body.data.roster).toHaveLength(3);
    expect(body.data.roster.map((row) => row.studentCode).sort()).toEqual([
      'NDS-DEMO-2026-S001',
      'NDS-DEMO-2026-S002',
      'NDS-DEMO-2026-S003',
    ]);
    expect(body.data.assessmentTypes.map((type) => type.name)).toEqual(['Devoir', 'Composition']);
  });

  it('reports configured=false with an empty roster-safe context when no policy covers the scope', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    // Publish a policy scoped only to Sixieme: Troisieme stays unconfigured.
    await publishLevelScopedPolicy(accessToken);

    const covered = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomSixA}&subjectId=${subjectMathId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect((readJson(covered) as ApiSuccess<GradeContextResponse>).data.configured).toBe(true);

    const uncovered = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomThreeA}&subjectId=${subjectMathId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(uncovered.statusCode).toBe(200);
    const body = readJson(uncovered) as ApiSuccess<GradeContextResponse>;
    expect(body.data.configured).toBe(false);
    expect(body.data.assessmentTypes).toHaveLength(0);
    expect(body.data.roster).toHaveLength(0);
  });

  it('lets a teacher read the context (role gate) but rejects an unknown scope', async () => {
    const masterToken = await loginAndReadAccessToken('directeur');
    await publishSchoolDefaultPolicy(masterToken);
    const accessToken = await loginAndReadAccessToken('enseignant');

    const response = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomSixA}&subjectId=${subjectMathId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(response.statusCode).toBe(200);
    expect((readJson(response) as ApiSuccess<GradeContextResponse>).data.configured).toBe(true);

    const missing = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomSixA}&subjectId=${subjectFrenchId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    // No class-subject row for French: 404, never a tenant leak.
    expect(missing.statusCode).toBe(404);
    expect((readJson(missing) as ApiFailure).error.code).toBe('CLASS_SUBJECT_NOT_FOUND');
  });

  // -------------------------------------------------------------------------
  // Assessment instances (roadmap §11.2)
  // -------------------------------------------------------------------------

  it('creates numbered instances: repeatable devoirs and a single composition', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);

    const devoir1 = await createInstance(accessToken, devoirTypeId);
    const devoir2 = await createInstance(accessToken, devoirTypeId);
    const composition = await createInstance(accessToken, compositionTypeId);

    expect(devoir1.label).toBe('Dev. 1');
    expect(devoir2.label).toBe('Dev. 2');
    expect(composition.label).toBe('Comp.');

    const listed = await server.inject({
      method: 'GET',
      url: `/assessment-instances?classSubjectId=${classSubjectMath}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(listed.statusCode).toBe(200);
    const instances = (readJson(listed) as ApiSuccess<{ instances: AssessmentInstanceView[] }>).data
      .instances;
    expect(instances).toHaveLength(3);
    expect(instances.every((instance) => instance.status === 'OPEN')).toBe(true);
  });

  it('rejects a second single instance and enforces the repeatable maximum', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);

    const duplicateSingle = await server.inject({
      method: 'POST',
      url: '/assessment-instances',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        classSubjectId: classSubjectMath,
        termId: termOneId,
        assessmentTypeDefinitionId: compositionTypeId,
      },
    });
    expect(duplicateSingle.statusCode).toBe(200);
    const second = await server.inject({
      method: 'POST',
      url: '/assessment-instances',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        classSubjectId: classSubjectMath,
        termId: termOneId,
        assessmentTypeDefinitionId: compositionTypeId,
      },
    });
    expect(second.statusCode).toBe(409);
    expect((readJson(second) as ApiFailure).error.code).toBe('ASSESSMENT_INSTANCE_SINGLE_EXISTS');

    for (let i = 0; i < 6; i += 1) {
      const created = await createInstance(accessToken, devoirTypeId);
      expect(created.status).toBe('OPEN');
    }
    const seventh = await server.inject({
      method: 'POST',
      url: '/assessment-instances',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        classSubjectId: classSubjectMath,
        termId: termOneId,
        assessmentTypeDefinitionId: devoirTypeId,
      },
    });
    expect(seventh.statusCode).toBe(409);
    expect((readJson(seventh) as ApiFailure).error.code).toBe(
      'ASSESSMENT_INSTANCE_MAXIMUM_REACHED'
    );
  });

  it('requires a reason to close an instance that already has marks', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const instance = await createInstance(accessToken, compositionTypeId);

    // Marks first, then close without a reason -> 422.
    await saveResults(accessToken, instance.id, [
      { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
    ]);

    const noReason = await server.inject({
      method: 'POST',
      url: `/assessment-instances/${instance.id}/close`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {},
    });
    expect(noReason.statusCode).toBe(422);
    expect((readJson(noReason) as ApiFailure).error.code).toBe('CLOSE_REASON_REQUIRED');

    const closed = await server.inject({
      method: 'POST',
      url: `/assessment-instances/${instance.id}/close`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Fin du trimestre' },
    });
    expect(closed.statusCode).toBe(200);
    expect(
      (readJson(closed) as ApiSuccess<{ instance: AssessmentInstanceView }>).data.instance
    ).toMatchObject({
      status: 'CLOSED',
      closeReason: 'Fin du trimestre',
    });
    expect(findLatestAuditAction()).toBe('ASSESSMENT_INSTANCE_CLOSE');
  });

  // -------------------------------------------------------------------------
  // Student results (roadmap §11.3)
  // -------------------------------------------------------------------------

  it('saves graded results including a real zero and returns the roster view', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const instance = await createInstance(accessToken, devoirTypeId);

    const saved = await saveResults(accessToken, instance.id, [
      { studentId: studentOneId, state: 'GRADED', resultHundredths: 0 },
      { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1450 },
      { studentId: studentThreeId, state: 'ABSENT', resultHundredths: null },
    ]);
    expect(saved).toHaveLength(3);
    const zero = requireFound(
      saved.find((row) => row.studentId === studentOneId),
      'zero row'
    );
    expect(zero.resultHundredths).toBe(0);
    expect(zero.state).toBe('GRADED');

    const listed = await server.inject({
      method: 'GET',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(listed.statusCode).toBe(200);
    const data = readJson(listed) as ApiSuccess<{
      roster: { studentId: string }[];
      results: StudentAssessmentResultView[];
    }>;
    expect(data.data.roster).toHaveLength(3);
    expect(data.data.results).toHaveLength(3);
    expect(findLatestAuditAction()).toBe('STUDENT_RESULTS_SAVE');
  });

  it('rejects a non-enrolled student, a state/value mismatch, and a stale version', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const instance = await createInstance(accessToken, devoirTypeId);

    const notEnrolled = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        results: [
          {
            studentId: '00000000-0000-4000-8000-00000000b299',
            state: 'GRADED',
            resultHundredths: 1000,
          },
        ],
      },
    });
    expect(notEnrolled.statusCode).toBe(422);
    expect((readJson(notEnrolled) as ApiFailure).error.code).toBe('STUDENT_NOT_ENROLLED');

    const mismatch = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { results: [{ studentId: studentOneId, state: 'MISSING', resultHundredths: 1000 }] },
    });
    expect(mismatch.statusCode).toBe(422);
    expect((readJson(mismatch) as ApiFailure).error.code).toBe('RESULT_STATE_VALUE_MISMATCH');

    // Two editors both load v1; the first saves, the second's replay is stale.
    const first = await saveResults(accessToken, instance.id, [
      { studentId: studentOneId, state: 'GRADED', resultHundredths: 1200 },
    ]);
    const row = requireFound(first[0], 'result row');
    expect(row.recordVersion).toBe(1);

    const editorA = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        results: [
          { studentId: studentOneId, state: 'GRADED', resultHundredths: 1250, recordVersion: 1 },
        ],
      },
    });
    expect(editorA.statusCode).toBe(200);

    const stale = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        results: [
          { studentId: studentOneId, state: 'GRADED', resultHundredths: 1300, recordVersion: 1 },
        ],
      },
    });
    expect(stale.statusCode).toBe(409);
    expect((readJson(stale) as ApiFailure).error.code).toBe('RESULT_STALE_VERSION');
  });

  it('keeps both schools isolated: a second school cannot see the first school instances', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const instance = await createInstance(accessToken, devoirTypeId);

    // Login in the second foundation school with its own master.
    const second = await server.inject({
      method: 'POST',
      url: '/auth/login',
      payload: {
        schoolCode: 'MND-DEMO',
        username: 'directeur',
        password: correctPassword,
        deviceName: 'Vitest',
      },
    });
    expect(second.statusCode).toBe(200);
    const secondToken = (readJson(second) as ApiSuccess<AuthTokenResponse>).data.accessToken;

    const missing = await server.inject({
      method: 'GET',
      url: `/assessment-instances/${instance.id}/results`,
      headers: { authorization: `Bearer ${secondToken}` },
    });
    expect(missing.statusCode).toBe(404);
    expect((readJson(missing) as ApiFailure).error.code).toBe('ASSESSMENT_INSTANCE_NOT_FOUND');
  });

  // -------------------------------------------------------------------------
  // Submissions (roadmap §11.7)
  // -------------------------------------------------------------------------

  it('creates a DRAFT submission idempotently for a term × class-subject', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    await publishSchoolDefaultPolicy(accessToken);

    const first = await server.inject({
      method: 'POST',
      url: '/grades/submissions',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { classSubjectId: classSubjectMath, termId: termOneId },
    });
    expect(first.statusCode).toBe(200);
    const submission = (readJson(first) as ApiSuccess<{ submission: SubmissionView }>).data
      .submission;
    expect(submission.status).toBe('DRAFT');
    expect(submission.teacherId).toBeNull();
    expect(findLatestAuditAction()).toBe('GRADE_SUBMISSION_CREATE');

    // The grade context exposes the lock for the grid in a single fetch.
    const context = await server.inject({
      method: 'GET',
      url: `/grades/context?classroomId=${classroomSixA}&subjectId=${subjectMathId}&termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect((readJson(context) as ApiSuccess<GradeContextResponse>).data.submission?.id).toBe(
      submission.id
    );

    // Retry-safe: the same pair returns the same submission, no duplicate row.
    const second = await server.inject({
      method: 'POST',
      url: '/grades/submissions',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { classSubjectId: classSubjectMath, termId: termOneId },
    });
    expect(second.statusCode).toBe(200);
    expect(
      (readJson(second) as ApiSuccess<{ submission: SubmissionView }>).data.submission.id
    ).toBe(submission.id);
  });

  it('blocks submission with counted, non-generic reasons when incomplete', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    expect(response.statusCode).toBe(422);
    const body = readJson(response) as ApiFailure;
    expect(body.error.code).toBe('SUBMISSION_INCOMPLETE');
    // Counted, machine-readable reasons - never a generic incomplete error.
    expect(body.error.message).toContain('0 Dev. sur un minimum de 2.');
    expect(body.error.message).toContain('La Comp. (obligatoire)');
  });

  it('submits only when every cell is filled, then locks the results', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const devoir1 = await createInstance(accessToken, devoirTypeId);
    const devoir2 = await createInstance(accessToken, devoirTypeId);
    const composition = await createInstance(accessToken, compositionTypeId);

    for (const instance of [devoir1, devoir2, composition]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1200 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1400 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 900 },
      ]);
    }

    const submitted = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(submitted.statusCode).toBe(200);
    expect(
      (readJson(submitted) as ApiSuccess<{ submission: SubmissionView }>).data.submission
    ).toMatchObject({
      id: submission.id,
      status: 'SUBMITTED',
      submittedBy: schoolMasterId,
    });
    expect(findLatestAuditAction()).toBe('GRADE_SUBMISSION_SUBMIT');

    // Retry-safe: submitting again returns the current state untouched.
    const resubmit = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(resubmit.statusCode).toBe(200);
    expect(
      (readJson(resubmit) as ApiSuccess<{ submission: SubmissionView }>).data.submission.status
    ).toBe('SUBMITTED');

    // Teacher editing is locked once submitted: results reject with 409.
    const lockedSave = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${devoir1.id}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        results: [{ studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 }],
      },
    });
    expect(lockedSave.statusCode).toBe(409);
    expect((readJson(lockedSave) as ApiFailure).error.code).toBe('SUBMISSION_LOCKED');
  });

  // -------------------------------------------------------------------------
  // SchoolMaster validation (roadmap §11.8-§11.11)
  // -------------------------------------------------------------------------

  it('validates a submitted submission: SUBMITTED -> VALIDATED', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    // Create instances and grade them fully.
    const dev1 = await createInstance(accessToken, devoirTypeId);
    const dev2 = await createInstance(accessToken, devoirTypeId);
    const comp = await createInstance(accessToken, compositionTypeId);
    for (const instance of [dev1, dev2, comp]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1600 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 1700 },
      ]);
    }

    // Submit.
    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    // Validate.
    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/validate`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(response.statusCode).toBe(200);
    const result = readJson(response) as ApiSuccess<{ submission: SubmissionView }>;
    expect(result.data.submission.status).toBe('VALIDATED');
    expect(result.data.submission.validatedBy).toBe(schoolMasterId);
    expect(findLatestAuditAction()).toBe('GRADE_SUBMISSION_VALIDATE');
  });

  it('rejects validation of a non-SUBMITTED submission', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const submission = await createSubmission(accessToken);

    // Try to validate a DRAFT submission.
    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/validate`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(response.statusCode).toBe(409);
    expect((readJson(response) as ApiFailure).error.code).toBe('SUBMISSION_INVALID_TRANSITION');
  });

  it('returns a submission to teacher: SUBMITTED -> RETURNED', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const dev1 = await createInstance(accessToken, devoirTypeId);
    const dev2 = await createInstance(accessToken, devoirTypeId);
    const comp = await createInstance(accessToken, compositionTypeId);
    for (const instance of [dev1, dev2, comp]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1600 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 1700 },
      ]);
    }

    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    // Return with reason.
    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/return`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Erreur de saisie pour l\u2019élève 2' },
    });
    expect(response.statusCode).toBe(200);
    const result = readJson(response) as ApiSuccess<{ submission: SubmissionView }>;
    expect(result.data.submission.status).toBe('RETURNED');
    expect(result.data.submission.returnReason).toBe('Erreur de saisie pour l\u2019élève 2');
    expect(result.data.submission.returnedBy).toBe(schoolMasterId);
    expect(findLatestAuditAction()).toBe('GRADE_SUBMISSION_RETURN');
  });

  it('rejects return with a reason shorter than 3 characters', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const dev1 = await createInstance(accessToken, devoirTypeId);
    const dev2 = await createInstance(accessToken, devoirTypeId);
    const comp = await createInstance(accessToken, compositionTypeId);
    for (const instance of [dev1, dev2, comp]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1600 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 1700 },
      ]);
    }

    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/return`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'ab' },
    });
    expect(response.statusCode).toBe(400);
    expect((readJson(response) as ApiFailure).error.code).toBe('VALIDATION_ERROR');
  });

  it('reopens a validated submission: VALIDATED -> REOPENED', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const dev1 = await createInstance(accessToken, devoirTypeId);
    const dev2 = await createInstance(accessToken, devoirTypeId);
    const comp = await createInstance(accessToken, compositionTypeId);
    for (const instance of [dev1, dev2, comp]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1600 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 1700 },
      ]);
    }

    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/validate`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    // Reopen.
    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/reopen`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Correction demandée par l\u2019inspecteur' },
    });
    expect(response.statusCode).toBe(200);
    const result = readJson(response) as ApiSuccess<{ submission: SubmissionView }>;
    expect(result.data.submission.status).toBe('REOPENED');
    expect(result.data.submission.reopenReason).toBe('Correction demandée par l\u2019inspecteur');
    expect(findLatestAuditAction()).toBe('GRADE_SUBMISSION_REOPEN');
  });

  it('rejects reopen of a non-VALIDATED submission', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');
    const { devoirTypeId, compositionTypeId } = await publishSchoolDefaultPolicy(accessToken);
    const submission = await createSubmission(accessToken);

    const dev1 = await createInstance(accessToken, devoirTypeId);
    const dev2 = await createInstance(accessToken, devoirTypeId);
    const comp = await createInstance(accessToken, compositionTypeId);
    for (const instance of [dev1, dev2, comp]) {
      await saveResults(accessToken, instance.id, [
        { studentId: studentOneId, state: 'GRADED', resultHundredths: 1500 },
        { studentId: studentTwoId, state: 'GRADED', resultHundredths: 1600 },
        { studentId: studentThreeId, state: 'GRADED', resultHundredths: 1700 },
      ]);
    }

    await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/submit`,
      headers: { authorization: `Bearer ${accessToken}` },
    });

    // Try to reopen a SUBMITTED (not VALIDATED).
    const response = await server.inject({
      method: 'POST',
      url: `/grades/submissions/${submission.id}/reopen`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Test reason' },
    });
    expect(response.statusCode).toBe(409);
    expect((readJson(response) as ApiFailure).error.code).toBe('SUBMISSION_INVALID_TRANSITION');
  });

  it('returns the validation dashboard with class-subject rows', async () => {
    const accessToken = await loginAndReadAccessToken('directeur');

    const response = await server.inject({
      method: 'GET',
      url: `/grades/validation-dashboard?termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(response.statusCode).toBe(200);
    const result = readJson(response) as ApiSuccess<{ rows: Array<{ classSubjectId: string; submissionStatus: string | null }> }>;
    expect(result.data.rows.length).toBeGreaterThan(0);
    // At least one row should exist for our class-subject.
    const mathRow = result.data.rows.find((r) => r.classSubjectId === classSubjectMath);
    expect(mathRow).toBeDefined();
  });

  it('rejects validation dashboard for a teacher', async () => {
    const accessToken = await loginAndReadAccessToken('enseignant');

    const response = await server.inject({
      method: 'GET',
      url: `/grades/validation-dashboard?termId=${termOneId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(response.statusCode).toBe(403);
  });

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  async function loginAndReadAccessToken(username: string, schoolCode = 'NDS-DEMO') {
    const response = await server.inject({
      method: 'POST',
      url: '/auth/login',
      payload: {
        schoolCode,
        username,
        password: correctPassword,
        deviceName: 'Vitest',
      },
    });

    expect(response.statusCode).toBe(200);
    return (readJson(response) as ApiSuccess<AuthTokenResponse>).data.accessToken;
  }

  /** Creates, scopes (school default) and publishes a policy; returns the persisted type ids. */
  async function publishSchoolDefaultPolicy(accessToken: string) {
    const draft = await server.inject({
      method: 'POST',
      url: '/grading-policies',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: validPolicyConfig(),
    });
    expect(draft.statusCode).toBe(200);
    const policyId = (readJson(draft) as ApiSuccess<GradingPolicyDetailResponse>).data.policy.id;

    const scopes = await server.inject({
      method: 'PUT',
      url: `/grading-policies/${policyId}/scopes`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { scopes: [{ scopeType: 'SCHOOL_DEFAULT', levelId: null, subjectId: null }] },
    });
    expect(scopes.statusCode).toBe(200);

    const publish = await server.inject({
      method: 'POST',
      url: `/grading-policies/${policyId}/publish`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(publish.statusCode).toBe(200);

    const detail = readJson(publish) as ApiSuccess<GradingPolicyDetailResponse>;
    const devoir = detail.data.policy.assessmentTypes.find((type) => type.name === 'Devoir');
    const composition = detail.data.policy.assessmentTypes.find(
      (type) => type.name === 'Composition'
    );
    if (!devoir?.id || !composition?.id) {
      throw new Error('fixture assessment types missing');
    }
    return { policyId, devoirTypeId: devoir.id, compositionTypeId: composition.id };
  }

  /** Publishes a policy scoped only to Sixieme (so Troisieme stays unconfigured). */
  async function publishLevelScopedPolicy(accessToken: string) {
    const draft = await server.inject({
      method: 'POST',
      url: '/grading-policies',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: validPolicyConfig(),
    });
    const policyId = (readJson(draft) as ApiSuccess<GradingPolicyDetailResponse>).data.policy.id;
    await server.inject({
      method: 'PUT',
      url: `/grading-policies/${policyId}/scopes`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { scopes: [{ scopeType: 'LEVEL', levelId: levelSixId, subjectId: null }] },
    });
    const publish = await server.inject({
      method: 'POST',
      url: `/grading-policies/${policyId}/publish`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(publish.statusCode).toBe(200);
  }

  async function createSubmission(accessToken: string): Promise<SubmissionView> {
    const response = await server.inject({
      method: 'POST',
      url: '/grades/submissions',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { classSubjectId: classSubjectMath, termId: termOneId },
    });
    expect(response.statusCode).toBe(200);
    return (readJson(response) as ApiSuccess<{ submission: SubmissionView }>).data.submission;
  }

  async function createInstance(
    accessToken: string,
    assessmentTypeDefinitionId: string
  ): Promise<AssessmentInstanceView> {
    const response = await server.inject({
      method: 'POST',
      url: '/assessment-instances',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { classSubjectId: classSubjectMath, termId: termOneId, assessmentTypeDefinitionId },
    });
    expect(response.statusCode).toBe(200);
    return (readJson(response) as ApiSuccess<{ instance: AssessmentInstanceView }>).data.instance;
  }

  async function saveResults(
    accessToken: string,
    instanceId: string,
    results: {
      studentId: string;
      state: string;
      resultHundredths: number | null;
      recordVersion?: number;
    }[]
  ) {
    const response = await server.inject({
      method: 'PUT',
      url: `/assessment-instances/${instanceId}/results`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { results },
    });
    expect(response.statusCode).toBe(200);
    return (readJson(response) as ApiSuccess<{ results: StudentAssessmentResultView[] }>).data
      .results;
  }

  function findLatestAuditAction() {
    const row = sqlite
      .prepare(`SELECT action FROM audit_log WHERE school_id = ? ORDER BY rowid DESC LIMIT 1`)
      .get(firstSchoolId) as { action: string } | undefined;

    return row?.action;
  }
});

function seedGradesFixture(sqlite: Database.Database) {
  sqlite
    .prepare(
      `UPDATE user SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?`
    )
    .run(passwordHash, schoolMasterId);
  // Second foundation school's master: the seed hash is an unusable
  // placeholder, so give it the test password too (isolation test logs in).
  sqlite
    .prepare(
      `UPDATE user SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?`
    )
    .run(passwordHash, '00000000-0000-4000-8000-000000000202');

  sqlite
    .prepare(
      `INSERT INTO user (id, school_id, username, password_hash, role) VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      '00000000-0000-4000-8000-000000000302',
      firstSchoolId,
      'enseignant',
      passwordHash,
      'TEACHER'
    );

  sqlite
    .prepare(
      `INSERT INTO academic_year (id, school_id, label, start_date, end_date, is_current) VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(academicYearId, firstSchoolId, '2026-2027', '2026-09-01', '2027-06-30');

  sqlite
    .prepare(
      `INSERT INTO term (id, school_id, academic_year_id, label, term_number, start_date, end_date, is_current) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    .run(termOneId, firstSchoolId, academicYearId, 'Trimestre 1', 1, '2026-09-01', '2026-12-19');

  const levels = [
    [levelSixId, '6E', 'Sixième', 1, 0],
    [levelThreeId, '3E', 'Troisième', 5, 1],
  ] as const;
  for (const [id, code, name, order, exam] of levels) {
    sqlite
      .prepare(
        `INSERT INTO class_level (id, school_id, code, name, display_order, is_exam_year) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, firstSchoolId, code, name, order, exam);
  }

  const students = [
    [studentOneId, 'NDS-DEMO-2026-S001', 'Ali', 'Ahmat', 'M', '2011-01-12'],
    [studentTwoId, 'NDS-DEMO-2026-S002', 'Aminata', 'Mahamat', 'F', '2012-03-14'],
    [studentThreeId, 'NDS-DEMO-2026-S003', 'Ibrahim', 'Ousmane', 'M', '2010-11-02'],
  ] as const;
  for (const [id, code, firstName, lastName, sex, dateOfBirth] of students) {
    sqlite
      .prepare(
        `INSERT INTO student (id, school_id, code, first_name, last_name, sex, date_of_birth) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, firstSchoolId, code, firstName, lastName, sex, dateOfBirth);
  }

  const classrooms = [
    [classroomSixA, academicYearId, levelSixId, '6E-A', '6e A'],
    [classroomThreeA, academicYearId, levelThreeId, '3E-A', '3e A'],
  ] as const;
  for (const [id, yearId, levelId, code, name] of classrooms) {
    sqlite
      .prepare(
        `INSERT INTO classroom (id, school_id, academic_year_id, class_level_id, code, name) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, firstSchoolId, yearId, levelId, code, name);
  }

  const subjects = [
    [subjectMathId, 'MATH', 'Mathématiques'],
    [subjectFrenchId, 'FR', 'Français'],
  ] as const;
  for (const [id, code, name] of subjects) {
    sqlite
      .prepare(
        `INSERT INTO subject (id, school_id, code, name, category) VALUES (?, ?, ?, ?, 'LANGUES')`
      )
      .run(id, firstSchoolId, code, name);
  }

  sqlite
    .prepare(
      `INSERT INTO class_subject (id, school_id, classroom_id, subject_id, coefficient, is_required) VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(classSubjectMath, firstSchoolId, classroomSixA, subjectMathId, 4);
  sqlite
    .prepare(
      `INSERT INTO class_subject (id, school_id, classroom_id, subject_id, coefficient, is_required) VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(classSubjectFrench, firstSchoolId, classroomThreeA, subjectFrenchId, 3);
  sqlite
    .prepare(
      `INSERT INTO class_subject (id, school_id, classroom_id, subject_id, coefficient, is_required) VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(classSubjectThreeMath, firstSchoolId, classroomThreeA, subjectMathId, 3);

  // One ACTIVE enrollment per student per year (AGENTS.md §9.3): all three
  // students live in 6E-A; 3E-A stays empty for the unconfigured-scope test.
  const enrollments = [
    [studentOneId, classroomSixA],
    [studentTwoId, classroomSixA],
    [studentThreeId, classroomSixA],
  ] as const;
  for (const [studentId, classroomId] of enrollments) {
    sqlite
      .prepare(
        `INSERT INTO class_enrollment (id, school_id, student_id, classroom_id, academic_year_id, status, enrollment_date) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`
      )
      .run(
        `${classroomId}-${studentId}`,
        firstSchoolId,
        studentId,
        classroomId,
        academicYearId,
        '2026-09-01'
      );
  }
}

function validPolicyConfig() {
  return {
    name: 'Devoirs + Composition',
    scaleMax: 20,
    passThreshold: 1000,
    decimalPrecision: 2,
    roundingMode: 'HALF_UP',
    effectiveAcademicYearId: null,
    assessmentTypes: [
      {
        id: 'dev-1',
        name: 'Devoir',
        shortName: 'Dev.',
        scaleMax: 20,
        occurrenceMode: 'REPEATABLE',
        minOccurrences: 2,
        maxOccurrences: 6,
        required: true,
        teacherCanCreateInstances: true,
        displayOrder: 1,
      },
      {
        id: 'comp-1',
        name: 'Composition',
        shortName: 'Comp.',
        scaleMax: 20,
        occurrenceMode: 'SINGLE',
        minOccurrences: 1,
        maxOccurrences: 1,
        required: true,
        teacherCanCreateInstances: false,
        displayOrder: 2,
      },
    ],
    derivedResults: [
      {
        id: 'derived-dev-1',
        name: 'Moyenne des devoirs',
        shortName: 'Moy. Dev.',
        operation: 'MEAN',
        sourceDefinitionIds: ['dev-1'],
        precision: 2,
        roundingMode: 'HALF_UP',
        displayOrder: 1,
      },
    ],
    subjectResult: {
      name: 'Moyenne matière',
      shortName: 'Moy. Mat.',
      precision: 2,
      roundingMode: 'HALF_UP',
      inputs: [
        { sourceDefinitionId: 'derived-dev-1', weight: 5000, displayOrder: 1 },
        { sourceDefinitionId: 'comp-1', weight: 5000, displayOrder: 2 },
      ],
    },
  };
}

function readJson(response: { body: string }) {
  return JSON.parse(response.body) as unknown;
}

function requireFound<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${label} to exist.`);
  }
  return value;
}

function applyAllMigrations(sqlite: Database.Database) {
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const migrationFile of migrationFiles) {
    const sql = readFileSync(join(migrationsDir, migrationFile), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      const trimmed = statement.trim();
      if (trimmed.length > 0) {
        sqlite.exec(trimmed);
      }
    }
  }
}

interface ApiSuccess<T> {
  success: true;
  data: T;
}

interface ApiFailure {
  success: false;
  error: { code: string; message: string };
}
