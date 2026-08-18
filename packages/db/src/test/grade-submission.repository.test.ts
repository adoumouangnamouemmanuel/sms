import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EduTrackDatabase } from '../client.js';
import { createTenantContext } from '../repositories/base.js';
import { createAcademicYearRepository } from '../repositories/academic-year.repository.js';
import { createClassLevelRepository } from '../repositories/class-level.repository.js';
import { createClassroomRepository } from '../repositories/classroom.repository.js';
import { createClassSubjectRepository } from '../repositories/class-subject.repository.js';
import { createGradeSubmissionRepository } from '../repositories/grade-submission.repository.js';
import { createSubjectRepository } from '../repositories/subject.repository.js';
import { createTermRepository } from '../repositories/term.repository.js';
import * as schema from '../schema.sqlite.js';
import { foundationSeed, seedFoundation } from '../seeds.js';

const migrationsDir = fileURLToPath(new URL('../../migrations/sqlite/', import.meta.url));
const fixedAt = '2026-08-15T10:00:00.000Z';

describe('grade submission repository (roadmap §11.7)', () => {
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

  const [firstSchool] = foundationSeed.schools;

  function tenant(schoolId: string = firstSchool.id) {
    return createTenantContext(schoolId);
  }

  function seedClassSubject() {
    const ctx = tenant();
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
    return { termId, classSubjectId: classSubject.id };
  }

  it('creates a DRAFT submission and finds it by term + class-subject', () => {
    const { termId, classSubjectId } = seedClassSubject();
    const repository = createGradeSubmissionRepository(db, tenant());

    const created = repository.create({ termId, classSubjectId, teacherId: null });

    expect(created).toMatchObject({
      termId,
      classSubjectId,
      teacherId: null,
      status: 'DRAFT',
      recordVersion: 1,
    });
    expect(repository.findByTermClassSubject(termId, classSubjectId)?.id).toBe(created.id);
    expect(repository.findById(created.id)?.status).toBe('DRAFT');
  });

  it('marks a submission SUBMITTED with actor and timestamp, bumping the version', () => {
    const { termId, classSubjectId } = seedClassSubject();
    const repository = createGradeSubmissionRepository(db, tenant());
    const created = repository.create({ termId, classSubjectId, teacherId: null });

    const submitted = repository.markSubmitted(
      created.id,
      '00000000-0000-4000-8000-000000000201',
      '2026-08-16T09:00:00.000Z'
    );

    expect(submitted).toMatchObject({
      status: 'SUBMITTED',
      submittedBy: '00000000-0000-4000-8000-000000000201',
      submittedAt: '2026-08-16T09:00:00.000Z',
      recordVersion: 2,
    });
    expect(repository.findByTermClassSubject(termId, classSubjectId)?.status).toBe('SUBMITTED');
  });

  it('enforces one active submission per term × class-subject', () => {
    const { termId, classSubjectId } = seedClassSubject();
    const repository = createGradeSubmissionRepository(db, tenant());
    repository.create({ termId, classSubjectId, teacherId: null });

    expect(() => repository.create({ termId, classSubjectId, teacherId: null })).toThrow(
      /UNIQUE constraint failed: grade_submission.school_id, grade_submission.term_id, grade_submission.class_subject_id/
    );
  });

  it('finds the submission lock even after a soft delete (findAny)', () => {
    const { termId, classSubjectId } = seedClassSubject();
    const repository = createGradeSubmissionRepository(db, tenant());
    const created = repository.create({ termId, classSubjectId, teacherId: null });
    const deleted = repository.archive(created.id, fixedAt);

    expect(deleted.deletedAt).not.toBeNull();
    expect(repository.findByTermClassSubject(termId, classSubjectId)).toBeUndefined();
    expect(repository.findAnyByTermClassSubject(termId, classSubjectId)?.id).toBe(created.id);
  });
});

function applyAllMigrations(sqlite: Database.Database) {
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const migrationFile of migrationFiles) {
    const migrationSql = readFileSync(join(migrationsDir, migrationFile), 'utf8');
    sqlite.exec(migrationSql);
  }
}
