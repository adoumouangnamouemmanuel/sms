import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { GradeSubmissionStatus } from '@edutrack/shared';
import type { RepositoryExecutor, TenantContext } from './base.js';
import { TenantScopedRepository } from './base.js';
import { gradeSubmission } from '../schema.sqlite.js';

export interface GradeSubmissionRecord {
  id: string;
  schoolId: string;
  termId: string;
  classSubjectId: string;
  teacherId: string | null;
  status: GradeSubmissionStatus;
  submittedAt: string | null;
  submittedBy: string | null;
  validatedAt: string | null;
  validatedBy: string | null;
  returnedAt: string | null;
  returnedBy: string | null;
  returnReason: string | null;
  reopenedAt: string | null;
  reopenedBy: string | null;
  reopenReason: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  recordVersion: number;
}

const gradeSubmissionColumns = {
  id: gradeSubmission.id,
  schoolId: gradeSubmission.schoolId,
  termId: gradeSubmission.termId,
  classSubjectId: gradeSubmission.classSubjectId,
  teacherId: gradeSubmission.teacherId,
  status: gradeSubmission.status,
  submittedAt: gradeSubmission.submittedAt,
  submittedBy: gradeSubmission.submittedBy,
  validatedAt: gradeSubmission.validatedAt,
  validatedBy: gradeSubmission.validatedBy,
  returnedAt: gradeSubmission.returnedAt,
  returnedBy: gradeSubmission.returnedBy,
  returnReason: gradeSubmission.returnReason,
  reopenedAt: gradeSubmission.reopenedAt,
  reopenedBy: gradeSubmission.reopenedBy,
  reopenReason: gradeSubmission.reopenReason,
  createdAt: gradeSubmission.createdAt,
  updatedAt: gradeSubmission.updatedAt,
  deletedAt: gradeSubmission.deletedAt,
  recordVersion: gradeSubmission.recordVersion,
};

export interface CreateGradeSubmissionInput {
  termId: string;
  classSubjectId: string;
  /** Assigned teacher, snapshotted at creation (roadmap §11.7); null when none. */
  teacherId: string | null;
}

/** Owns grade-submission rows for one tenant (roadmap §11.7). */
export class GradeSubmissionRepository extends TenantScopedRepository {
  create(input: CreateGradeSubmissionInput): GradeSubmissionRecord {
    return this.db
      .insert(gradeSubmission)
      .values({
        id: randomUUID(),
        schoolId: this.schoolId,
        termId: input.termId,
        classSubjectId: input.classSubjectId,
        teacherId: input.teacherId,
      })
      .returning(gradeSubmissionColumns)
      .get();
  }

  findById(id: string): GradeSubmissionRecord | undefined {
    return this.db
      .select(gradeSubmissionColumns)
      .from(gradeSubmission)
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .get();
  }

  findByTermClassSubject(
    termId: string,
    classSubjectId: string
  ): GradeSubmissionRecord | undefined {
    return this.db
      .select(gradeSubmissionColumns)
      .from(gradeSubmission)
      .where(
        and(
          eq(gradeSubmission.schoolId, this.schoolId),
          eq(gradeSubmission.termId, termId),
          eq(gradeSubmission.classSubjectId, classSubjectId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .get();
  }

  /** The submission lock for a term × class-subject, including soft-deleted rows. */
  findAnyByTermClassSubject(
    termId: string,
    classSubjectId: string
  ): GradeSubmissionRecord | undefined {
    return this.db
      .select(gradeSubmissionColumns)
      .from(gradeSubmission)
      .where(
        and(
          eq(gradeSubmission.schoolId, this.schoolId),
          eq(gradeSubmission.termId, termId),
          eq(gradeSubmission.classSubjectId, classSubjectId)
        )
      )
      .get();
  }

  archive(id: string, archivedAt: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        deletedAt: archivedAt,
        updatedAt: archivedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  markSubmitted(id: string, submittedBy: string, submittedAt: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        status: 'SUBMITTED',
        submittedBy,
        submittedAt,
        updatedAt: submittedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  markReturned(id: string, returnedBy: string, returnedAt: string, reason: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        status: 'RETURNED',
        returnedBy,
        returnedAt,
        returnReason: reason,
        updatedAt: returnedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  markValidated(id: string, validatedBy: string, validatedAt: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        status: 'VALIDATED',
        validatedBy,
        validatedAt,
        updatedAt: validatedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  markReopened(id: string, reopenedBy: string, reopenedAt: string, reason: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        status: 'REOPENED',
        reopenedBy,
        reopenedAt,
        reopenReason: reason,
        updatedAt: reopenedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  markResubmitted(id: string, submittedBy: string, submittedAt: string): GradeSubmissionRecord {
    return this.db
      .update(gradeSubmission)
      .set({
        status: 'SUBMITTED',
        submittedBy,
        submittedAt,
        updatedAt: submittedAt,
        recordVersion: sql`${gradeSubmission.recordVersion} + 1`,
      })
      .where(
        and(
          eq(gradeSubmission.id, id),
          eq(gradeSubmission.schoolId, this.schoolId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .returning(gradeSubmissionColumns)
      .get();
  }

  /** All submissions for a given term, ordered by class-subject. */
  listByTerm(termId: string): GradeSubmissionRecord[] {
    return this.db
      .select(gradeSubmissionColumns)
      .from(gradeSubmission)
      .where(
        and(
          eq(gradeSubmission.schoolId, this.schoolId),
          eq(gradeSubmission.termId, termId),
          isNull(gradeSubmission.deletedAt)
        )
      )
      .all();
  }
}

export function createGradeSubmissionRepository(db: RepositoryExecutor, tenant: TenantContext) {
  return new GradeSubmissionRepository(db, tenant);
}
