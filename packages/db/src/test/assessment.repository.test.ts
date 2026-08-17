import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GradingPolicyConfig } from '@edutrack/shared';
import type { EduTrackDatabase } from '../client.js';
import { createTenantContext } from '../repositories/base.js';
import { createAcademicYearRepository } from '../repositories/academic-year.repository.js';
import { createAssessmentInstanceRepository } from '../repositories/assessment-instance.repository.js';
import { createClassLevelRepository } from '../repositories/class-level.repository.js';
import { createClassroomRepository } from '../repositories/classroom.repository.js';
import { createClassSubjectRepository } from '../repositories/class-subject.repository.js';
import { createGradingPolicyRepository } from '../repositories/grading-policy.repository.js';
import { createStudentAssessmentResultRepository } from '../repositories/student-assessment-result.repository.js';
import { createStudentRepository } from '../repositories/student.repository.js';
import { createSubjectRepository } from '../repositories/subject.repository.js';
import { createTermRepository } from '../repositories/term.repository.js';
import * as schema from '../schema.sqlite.js';
import { foundationSeed, seedFoundation } from '../seeds.js';

const migrationsDir = fileURLToPath(new URL('../../migrations/sqlite/', import.meta.url));
const fixedAt = '2026-08-15T10:00:00.000Z';
// Seeded SCHOOL_MASTER of the first foundation school (FK target for actor ids).
const seededUserId = '00000000-0000-4000-8000-000000000201';

describe('assessment repositories (roadmap §11.2-§11.3)', () => {
  let sqlite: Database.Database;
  let db: EduTrackDatabase;

  beforeEach(() => {
    sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    applyAllMigrations(sqlite);
    db = drizzle(sqlite, { schema });
    seedFoundation(db);
  });

  afterEach(() => {
    sqlite.close();
  });

  const [firstSchool, secondSchool] = foundationSeed.schools;

  function tenant(schoolId: string = firstSchool.id) {
    return createTenantContext(schoolId);
  }

  function validConfig(): GradingPolicyConfig {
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
      derivedResults: [],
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

  /** School + year + current term + level + classroom + subject + classSubject. */
  function seedClassSubject(schoolId: string = firstSchool.id) {
    const ctx = tenant(schoolId);
    const year = createAcademicYearRepository(db, ctx).createCurrent(
      { label: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30' },
      fixedAt
    );
    createTermRepository(db, ctx).replaceForAcademicYear(
      year.id,
      [
        {
          label: 'Trimestre 1',
          termNumber: 1,
          startDate: '2026-09-01',
          endDate: '2026-12-19',
          isCurrent: true,
        },
      ],
      fixedAt
    );
    const termId = createTermRepository(db, ctx).listForAcademicYear(year.id)[0]?.id;
    if (!termId) {
      throw new Error('fixture term missing');
    }
    createClassLevelRepository(db, ctx).replaceActive(
      [{ code: '6E', name: 'Sixième', displayOrder: 1, isExamYear: false }],
      fixedAt
    );
    const level = createClassLevelRepository(db, ctx).listActive()[0];
    if (!level) {
      throw new Error('fixture level missing');
    }
    const classroom = createClassroomRepository(db, ctx).create({
      academicYearId: year.id,
      classLevelId: level.id,
      code: '6E-A',
    });
    const subject = createSubjectRepository(db, ctx).create({
      code: 'MATH',
      name: 'Mathématiques',
      category: 'MATHEMATIQUES',
    });
    const classSubject = createClassSubjectRepository(db, ctx).create({
      classroomId: classroom.id,
      subjectId: subject.id,
      coefficient: 4,
      isRequired: true,
    });
    return { yearId: year.id, termId, classSubjectId: classSubject.id };
  }

  /** Seeded SCHOOL_MASTER of a foundation school (FK target for actor ids). */
  function seededUserForSchool(schoolId: string) {
    return schoolId === firstSchool.id ? seededUserId : '00000000-0000-4000-8000-000000000202';
  }

  /** Published grading policy; returns policy id + the assessment-type definition ids. */
  function seedPolicy(schoolId: string = firstSchool.id) {
    const repository = createGradingPolicyRepository(db, tenant(schoolId));
    const userId = seededUserForSchool(schoolId);
    const policyId = repository.createDraft(
      { logicalPolicyId: 'policy-1', version: 1, createdBy: userId, config: validConfig() },
      fixedAt
    );
    repository.publish(policyId, userId, fixedAt, null);
    const detail = repository.findDetail(policyId);
    if (!detail) {
      throw new Error('fixture policy missing');
    }
    // Persisted ids are fresh UUIDs; locate the persisted definitions by name.
    const devoir = detail.config.assessmentTypes.find((type) => type.name === 'Devoir');
    const composition = detail.config.assessmentTypes.find((type) => type.name === 'Composition');
    if (!devoir?.id || !composition?.id) {
      throw new Error('fixture assessment types missing');
    }
    return { policyId, devoirTypeId: devoir.id, compositionTypeId: composition.id };
  }

  // -------------------------------------------------------------------------
  // Assessment instances (roadmap §11.2)
  // -------------------------------------------------------------------------

  it('creates a numbered instance for a repeatable type and a single for SINGLE', () => {
    const repository = createAssessmentInstanceRepository(db, tenant());
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId, compositionTypeId } = seedPolicy();

    const devoir1 = repository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });
    const devoir2 = repository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 2,
      label: 'Devoir 2',
      createdBy: seededUserId,
    });
    const composition = repository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: compositionTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Composition',
      createdBy: seededUserId,
    });

    expect(devoir1).toMatchObject({ instanceNumber: 1, status: 'OPEN', recordVersion: 1 });
    expect(devoir2.instanceNumber).toBe(2);
    expect(composition).toMatchObject({ instanceNumber: 1, label: 'Composition' });
  });

  it('rejects a duplicate instance number for the same type/class-subject/term', () => {
    const repository = createAssessmentInstanceRepository(db, tenant());
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId } = seedPolicy();

    repository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });
    expect(() =>
      repository.create({
        classSubjectId,
        termId,
        assessmentTypeDefinitionId: devoirTypeId,
        gradingPolicyId: policyId,
        instanceNumber: 1,
        label: 'Devoir 1 bis',
        createdBy: seededUserId,
      })
    ).toThrow();
  });

  it('lists instances for a class-subject + term and isolates tenants', () => {
    const first = tenant();
    const second = tenant(secondSchool.id);
    const firstRepository = createAssessmentInstanceRepository(db, first);
    const secondRepository = createAssessmentInstanceRepository(db, second);
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId } = seedPolicy();
    // Same ids in the other school: rows must stay apart.
    const other = seedClassSubject(secondSchool.id);
    const otherPolicy = seedPolicy(secondSchool.id);

    firstRepository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });
    secondRepository.create({
      classSubjectId: other.classSubjectId,
      termId: other.termId,
      assessmentTypeDefinitionId: otherPolicy.devoirTypeId,
      gradingPolicyId: otherPolicy.policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserForSchool(secondSchool.id),
    });

    expect(firstRepository.listForClassSubjectTerm(classSubjectId, termId)).toHaveLength(1);
    // Cross-school read of the same class-subject id finds nothing.
    expect(secondRepository.listForClassSubjectTerm(classSubjectId, termId)).toHaveLength(0);
  });

  it('closes an instance, bumps the version, and requires a reason when marks exist (service-side rule)', () => {
    const repository = createAssessmentInstanceRepository(db, tenant());
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, compositionTypeId } = seedPolicy();

    const created = repository.create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: compositionTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Composition',
      createdBy: seededUserId,
    });
    const closed = repository.close(
      created.id,
      { closedBy: seededUserId, reason: 'Fin du trimestre' },
      fixedAt
    );

    expect(closed).toMatchObject({
      status: 'CLOSED',
      closeReason: 'Fin du trimestre',
      recordVersion: 2,
    });
    // Closing again keeps bumping and preserves the first close metadata.
    const closedAgain = repository.close(created.id, { closedBy: seededUserId }, fixedAt);
    expect(closedAgain?.recordVersion).toBe(3);
  });

  // -------------------------------------------------------------------------
  // Student assessment results (roadmap §11.3)
  // -------------------------------------------------------------------------

  /** Seeds two real students (FK targets) and returns their ids. */
  function seedStudents(schoolId: string = firstSchool.id) {
    const repository = createStudentRepository(db, tenant(schoolId));
    const first = repository.create({ code: 'S-TEST-001', firstName: 'Ali', lastName: 'Ahmat' });
    const second = repository.create({
      code: 'S-TEST-002',
      firstName: 'Aminata',
      lastName: 'Mahamat',
    });
    return { studentOneId: first.id, studentTwoId: second.id };
  }

  it('inserts a graded row and enforces state/value coherence at the DB layer', () => {
    const results = createStudentAssessmentResultRepository(db, tenant());
    const { studentOneId } = seedStudents();
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, compositionTypeId } = seedPolicy();
    const instance = createAssessmentInstanceRepository(db, tenant()).create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: compositionTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Composition',
      createdBy: seededUserId,
    });

    const saved = results.save({
      id: null,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'GRADED',
      resultHundredths: 1450,
      enteredBy: seededUserId,
    });

    expect(saved).toMatchObject({
      state: 'GRADED',
      resultHundredths: 1450,
      enteredBy: seededUserId,
      recordVersion: 1,
    });
    expect(results.listForInstance(instance.id)).toHaveLength(1);
    expect(results.countGradedForInstance(instance.id)).toBe(1);
  });

  it('stores non-graded states without a value and zero as a real grade', () => {
    const results = createStudentAssessmentResultRepository(db, tenant());
    const { studentOneId, studentTwoId } = seedStudents();
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId } = seedPolicy();
    const instance = createAssessmentInstanceRepository(db, tenant()).create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });

    const absent = results.save({
      id: null,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'ABSENT',
      resultHundredths: null,
      enteredBy: seededUserId,
    });
    expect(absent?.state).toBe('ABSENT');
    expect(absent?.resultHundredths).toBeNull();

    // Zero is a valid grade and never means missing.
    const zero = results.save({
      id: null,
      assessmentInstanceId: instance.id,
      studentId: studentTwoId,
      state: 'GRADED',
      resultHundredths: 0,
      enteredBy: seededUserId,
    });
    expect(zero?.resultHundredths).toBe(0);
    expect(results.countGradedForInstance(instance.id)).toBe(1);
  });

  it('rejects a GRADED row without a value and a non-graded row with one (CHECK)', () => {
    const results = createStudentAssessmentResultRepository(db, tenant());
    const { studentOneId, studentTwoId } = seedStudents();
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId } = seedPolicy();
    const instance = createAssessmentInstanceRepository(db, tenant()).create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });

    expect(() =>
      results.save({
        id: null,
        assessmentInstanceId: instance.id,
        studentId: studentOneId,
        state: 'GRADED',
        resultHundredths: null,
        enteredBy: seededUserId,
      })
    ).toThrow();

    expect(() =>
      results.save({
        id: null,
        assessmentInstanceId: instance.id,
        studentId: studentTwoId,
        state: 'MISSING',
        resultHundredths: 1000,
        enteredBy: seededUserId,
      })
    ).toThrow();
  });

  it('updates a row with optimistic concurrency and rejects a stale version', () => {
    const results = createStudentAssessmentResultRepository(db, tenant());
    const { studentOneId } = seedStudents();
    const { termId, classSubjectId } = seedClassSubject();
    const { policyId, devoirTypeId } = seedPolicy();
    const instance = createAssessmentInstanceRepository(db, tenant()).create({
      classSubjectId,
      termId,
      assessmentTypeDefinitionId: devoirTypeId,
      gradingPolicyId: policyId,
      instanceNumber: 1,
      label: 'Devoir 1',
      createdBy: seededUserId,
    });

    const first = results.save({
      id: null,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'GRADED',
      resultHundredths: 1200,
      enteredBy: seededUserId,
    });
    if (!first) {
      throw new Error('fixture row missing');
    }

    // Editor A saves from the loaded version 1 -> bumps to 2.
    const firstUpdate = results.save({
      id: first.id,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'GRADED',
      resultHundredths: 1250,
      enteredBy: seededUserId,
      expectedRecordVersion: 1,
    });
    expect(firstUpdate?.recordVersion).toBe(2);

    // Editor B still holds version 1 -> stale write must be rejected.
    const stale = results.save({
      id: first.id,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'GRADED',
      resultHundredths: 1300,
      enteredBy: seededUserId,
      expectedRecordVersion: 1,
    });
    expect(stale).toBeUndefined();

    // A fresh write with the current version 2 succeeds.
    const updated = results.save({
      id: first.id,
      assessmentInstanceId: instance.id,
      studentId: studentOneId,
      state: 'GRADED',
      resultHundredths: 1300,
      enteredBy: seededUserId,
      expectedRecordVersion: 2,
    });
    expect(updated).toMatchObject({ resultHundredths: 1300, recordVersion: 3 });
  });
});

function applyAllMigrations(db: Database.Database) {
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) {
      const trimmed = statement.trim();
      if (trimmed.length > 0) {
        db.exec(trimmed);
      }
    }
  }
}
