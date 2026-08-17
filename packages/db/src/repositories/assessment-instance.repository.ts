import { and, asc, eq, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { RepositoryExecutor, TenantContext } from './base.js';
import { TenantScopedRepository } from './base.js';
import { assessmentInstance } from '../schema.sqlite.js';

export interface CreateAssessmentInstanceInput {
  classSubjectId: string;
  termId: string;
  assessmentTypeDefinitionId: string;
  gradingPolicyId: string;
  instanceNumber: number;
  label: string;
  createdBy: string;
}

export interface AssessmentInstanceRecord {
  id: string;
  schoolId: string;
  classSubjectId: string;
  termId: string;
  assessmentTypeDefinitionId: string;
  gradingPolicyId: string;
  instanceNumber: number;
  label: string;
  status: 'OPEN' | 'CLOSED';
  createdBy: string | null;
  closedBy: string | null;
  closedAt: string | null;
  closeReason: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  recordVersion: number;
}

const assessmentInstanceColumns = {
  id: assessmentInstance.id,
  schoolId: assessmentInstance.schoolId,
  classSubjectId: assessmentInstance.classSubjectId,
  termId: assessmentInstance.termId,
  assessmentTypeDefinitionId: assessmentInstance.assessmentTypeDefinitionId,
  gradingPolicyId: assessmentInstance.gradingPolicyId,
  instanceNumber: assessmentInstance.instanceNumber,
  label: assessmentInstance.label,
  status: assessmentInstance.status,
  createdBy: assessmentInstance.createdBy,
  closedBy: assessmentInstance.closedBy,
  closedAt: assessmentInstance.closedAt,
  closeReason: assessmentInstance.closeReason,
  createdAt: assessmentInstance.createdAt,
  updatedAt: assessmentInstance.updatedAt,
  deletedAt: assessmentInstance.deletedAt,
  recordVersion: assessmentInstance.recordVersion,
};

/** Owns assessment-instance rows for one tenant (roadmap §11.2). */
export class AssessmentInstanceRepository extends TenantScopedRepository {
  create(input: CreateAssessmentInstanceInput): AssessmentInstanceRecord {
    return this.db
      .insert(assessmentInstance)
      .values({
        id: randomUUID(),
        schoolId: this.schoolId,
        classSubjectId: input.classSubjectId,
        termId: input.termId,
        assessmentTypeDefinitionId: input.assessmentTypeDefinitionId,
        gradingPolicyId: input.gradingPolicyId,
        instanceNumber: input.instanceNumber,
        label: input.label,
        createdBy: input.createdBy,
      })
      .returning(assessmentInstanceColumns)
      .get();
  }

  findById(id: string): AssessmentInstanceRecord | undefined {
    return this.db
      .select(assessmentInstanceColumns)
      .from(assessmentInstance)
      .where(and(eq(assessmentInstance.id, id), eq(assessmentInstance.schoolId, this.schoolId)))
      .get();
  }

  /** Live instances for a class-subject + term, ordered by type then number. */
  listForClassSubjectTerm(classSubjectId: string, termId: string): AssessmentInstanceRecord[] {
    return this.db
      .select(assessmentInstanceColumns)
      .from(assessmentInstance)
      .where(
        and(
          eq(assessmentInstance.schoolId, this.schoolId),
          eq(assessmentInstance.classSubjectId, classSubjectId),
          eq(assessmentInstance.termId, termId),
          isNull(assessmentInstance.deletedAt)
        )
      )
      .orderBy(
        asc(assessmentInstance.assessmentTypeDefinitionId),
        asc(assessmentInstance.instanceNumber)
      )
      .all();
  }

  /** Live instance count for one type within a class-subject + term. */
  countForType(classSubjectId: string, termId: string, assessmentTypeDefinitionId: string): number {
    const row = this.db
      .select({ value: assessmentInstance.id })
      .from(assessmentInstance)
      .where(
        and(
          eq(assessmentInstance.schoolId, this.schoolId),
          eq(assessmentInstance.classSubjectId, classSubjectId),
          eq(assessmentInstance.termId, termId),
          eq(assessmentInstance.assessmentTypeDefinitionId, assessmentTypeDefinitionId),
          isNull(assessmentInstance.deletedAt)
        )
      )
      .all();
    return row.length;
  }

  /** Closes an OPEN instance; requires a reason once marks exist (service enforces). */
  close(
    id: string,
    input: { closedBy: string; reason?: string },
    updatedAt: string
  ): AssessmentInstanceRecord | undefined {
    const existing = this.findById(id);
    if (!existing) {
      return undefined;
    }
    return this.db
      .update(assessmentInstance)
      .set({
        status: 'CLOSED',
        closedBy: input.closedBy,
        closedAt: updatedAt,
        closeReason: input.reason ?? null,
        updatedAt,
        recordVersion: existing.recordVersion + 1,
      })
      .where(and(eq(assessmentInstance.id, id), eq(assessmentInstance.schoolId, this.schoolId)))
      .returning(assessmentInstanceColumns)
      .get();
  }
}

export function createAssessmentInstanceRepository(
  db: RepositoryExecutor,
  tenant: TenantContext
): AssessmentInstanceRepository {
  return new AssessmentInstanceRepository(db, tenant);
}
