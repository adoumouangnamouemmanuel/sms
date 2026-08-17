import { and, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { StudentResultState } from '@edutrack/shared';
import type { RepositoryExecutor, TenantContext } from './base.js';
import { TenantScopedRepository } from './base.js';
import { studentAssessmentResult } from '../schema.sqlite.js';

export interface SaveStudentAssessmentResultInput {
  id: string | null;
  assessmentInstanceId: string;
  studentId: string;
  state: StudentResultState;
  resultHundredths: number | null;
  enteredBy: string;
  /** Optimistic concurrency: required when updating an existing row. */
  expectedRecordVersion?: number;
}

export interface StudentAssessmentResultRecord {
  id: string;
  schoolId: string;
  assessmentInstanceId: string;
  studentId: string;
  state: StudentResultState;
  resultHundredths: number | null;
  enteredBy: string | null;
  enteredAt: string | null;
  deletedAt: string | null;
  recordVersion: number;
}

const resultColumns = {
  id: studentAssessmentResult.id,
  schoolId: studentAssessmentResult.schoolId,
  assessmentInstanceId: studentAssessmentResult.assessmentInstanceId,
  studentId: studentAssessmentResult.studentId,
  state: studentAssessmentResult.state,
  resultHundredths: studentAssessmentResult.resultHundredths,
  enteredBy: studentAssessmentResult.enteredBy,
  enteredAt: studentAssessmentResult.enteredAt,
  deletedAt: studentAssessmentResult.deletedAt,
  recordVersion: studentAssessmentResult.recordVersion,
};

/** Owns student assessment-result rows for one tenant (roadmap §11.3). */
export class StudentAssessmentResultRepository extends TenantScopedRepository {
  findActive(
    assessmentInstanceId: string,
    studentId: string
  ): StudentAssessmentResultRecord | undefined {
    return this.db
      .select(resultColumns)
      .from(studentAssessmentResult)
      .where(
        and(
          eq(studentAssessmentResult.schoolId, this.schoolId),
          eq(studentAssessmentResult.assessmentInstanceId, assessmentInstanceId),
          eq(studentAssessmentResult.studentId, studentId),
          isNull(studentAssessmentResult.deletedAt)
        )
      )
      .get();
  }

  listForInstance(assessmentInstanceId: string): StudentAssessmentResultRecord[] {
    return this.db
      .select(resultColumns)
      .from(studentAssessmentResult)
      .where(
        and(
          eq(studentAssessmentResult.schoolId, this.schoolId),
          eq(studentAssessmentResult.assessmentInstanceId, assessmentInstanceId),
          isNull(studentAssessmentResult.deletedAt)
        )
      )
      .all();
  }

  /** Counts GRADED rows for an instance (drives close-with-marks audit). */
  countGradedForInstance(assessmentInstanceId: string): number {
    const rows = this.db
      .select({ id: studentAssessmentResult.id })
      .from(studentAssessmentResult)
      .where(
        and(
          eq(studentAssessmentResult.schoolId, this.schoolId),
          eq(studentAssessmentResult.assessmentInstanceId, assessmentInstanceId),
          eq(studentAssessmentResult.state, 'GRADED'),
          isNull(studentAssessmentResult.deletedAt)
        )
      )
      .all();
    return rows.length;
  }

  /**
   * Inserts or updates one result row with optimistic concurrency.
   * Returns undefined when the update hit a stale record version.
   */
  save(input: SaveStudentAssessmentResultInput): StudentAssessmentResultRecord | undefined {
    const now = new Date().toISOString();
    const existing = input.id
      ? this.db
          .select(resultColumns)
          .from(studentAssessmentResult)
          .where(
            and(
              eq(studentAssessmentResult.id, input.id),
              eq(studentAssessmentResult.schoolId, this.schoolId)
            )
          )
          .get()
      : undefined;

    if (!existing) {
      return this.db
        .insert(studentAssessmentResult)
        .values({
          id: randomUUID(),
          schoolId: this.schoolId,
          assessmentInstanceId: input.assessmentInstanceId,
          studentId: input.studentId,
          state: input.state,
          resultHundredths: input.resultHundredths,
          enteredBy: input.enteredBy,
          enteredAt: now,
        })
        .returning(resultColumns)
        .get();
    }

    if (
      input.expectedRecordVersion !== undefined &&
      input.expectedRecordVersion !== existing.recordVersion
    ) {
      return undefined;
    }

    return this.db
      .update(studentAssessmentResult)
      .set({
        state: input.state,
        resultHundredths: input.resultHundredths,
        enteredBy: input.enteredBy,
        enteredAt: existing.enteredAt ?? now,
        updatedAt: now,
        recordVersion: existing.recordVersion + 1,
      })
      .where(
        and(
          eq(studentAssessmentResult.id, existing.id),
          eq(studentAssessmentResult.schoolId, this.schoolId)
        )
      )
      .returning(resultColumns)
      .get();
  }
}

export function createStudentAssessmentResultRepository(
  db: RepositoryExecutor,
  tenant: TenantContext
): StudentAssessmentResultRepository {
  return new StudentAssessmentResultRepository(db, tenant);
}
