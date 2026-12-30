import {
  createAssessmentInstanceRepository,
  createAuditLogRepository,
  createClassroomRepository,
  createClassSubjectRepository,
  createStudentAssessmentResultRepository,
  createTenantContext,
  withTransaction,
  type EduTrackDatabase,
  type TenantContext,
} from '@edutrack/db';
import { can, canCreateInstance, canCloseInstance, instanceLabel } from '@edutrack/domain';
import type {
  AssessmentInstanceView,
  CloseAssessmentInstanceRequest,
  CreateAssessmentInstanceRequest,
} from '@edutrack/shared';
import type { AuthenticatedUser, RequestAuditContext } from '../auth/index.js';
import type { GradingPolicyService } from '../configuration/grading-policy.service.js';
import {
  assessmentInstanceAlreadyClosed,
  assessmentInstanceMaximumReached,
  assessmentInstanceNotFound,
  assessmentInstanceSingleExists,
  assessmentTypeNotFound,
  classSubjectNotFound,
  closeReasonRequired,
  gradingPolicyNotResolved,
  gradesForbidden,
} from './grades.errors.js';

export interface AssessmentInstancesServiceOptions {
  now?: () => Date;
}

/**
 * Phase 5.1 assessment instances (roadmap §11.2). Instances are always bound
 * to the resolved published policy for the class-subject's scope and to a
 * specific assessment-type definition of that policy; the occurrence window
 * ([min, max] for REPEATABLE, exactly one for SINGLE) comes from the pinned
 * policy version, never from hard-coded labels.
 */
export class AssessmentInstancesService {
  private readonly now: () => Date;

  constructor(
    private readonly db: EduTrackDatabase,
    private readonly gradingPolicyService: GradingPolicyService,
    options: AssessmentInstancesServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
  }

  list(
    actor: AuthenticatedUser,
    query: { classSubjectId: string; termId: string }
  ): AssessmentInstanceView[] {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);
    const repository = createAssessmentInstanceRepository(this.db, tenant);
    return repository
      .listForClassSubjectTerm(query.classSubjectId, query.termId)
      .map((instance) => ({
        id: instance.id,
        schoolId: instance.schoolId,
        classSubjectId: instance.classSubjectId,
        termId: instance.termId,
        assessmentTypeDefinitionId: instance.assessmentTypeDefinitionId,
        gradingPolicyId: instance.gradingPolicyId,
        instanceNumber: instance.instanceNumber,
        label: instance.label,
        status: instance.status,
        createdBy: instance.createdBy,
        closedBy: instance.closedBy,
        closedAt: instance.closedAt,
        closeReason: instance.closeReason,
        createdAt: instance.createdAt,
        updatedAt: instance.updatedAt,
        recordVersion: instance.recordVersion,
      }));
  }

  create(
    actor: AuthenticatedUser,
    input: CreateAssessmentInstanceRequest,
    requestContext: RequestAuditContext = {}
  ): AssessmentInstanceView {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const classSubject = createClassSubjectRepository(transaction, tenant).findById(
        input.classSubjectId
      );
      if (!classSubject) {
        throw classSubjectNotFound();
      }

      const policy = this.resolvePolicyForClassSubject(
        actor,
        classSubject.classroomId,
        classSubject.subjectId
      );
      const definition = policy.assessmentTypes.find(
        (type) => type.id === input.assessmentTypeDefinitionId
      );
      if (!definition?.id) {
        throw assessmentTypeNotFound();
      }

      // Teachers may only create instances for types explicitly allowed by the
      // grading policy. Admins/SchoolMasters bypass this check.
      if (
        !definition.teacherCanCreateInstances &&
        actor.role === 'TEACHER'
      ) {
        throw gradesForbidden();
      }

      const repository = createAssessmentInstanceRepository(transaction, tenant);
      const existingCount = repository.countForType(
        input.classSubjectId,
        input.termId,
        definition.id
      );
      const verdict = canCreateInstance({
        occurrenceMode: definition.occurrenceMode,
        existingCount,
        minOccurrences: definition.minOccurrences,
        maxOccurrences: definition.maxOccurrences,
      });
      if (!verdict.ok) {
        if (verdict.reason === 'SINGLE_ALREADY_EXISTS') {
          throw assessmentInstanceSingleExists();
        }
        throw assessmentInstanceMaximumReached();
      }

      const instance = repository.create({
        classSubjectId: input.classSubjectId,
        termId: input.termId,
        assessmentTypeDefinitionId: definition.id,
        gradingPolicyId: policy.id,
        instanceNumber: verdict.instanceNumber,
        label: instanceLabel(
          definition.occurrenceMode,
          definition.shortName,
          verdict.instanceNumber
        ),
        createdBy: actor.id,
      });

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'ASSESSMENT_INSTANCE_CREATE',
        targetType: 'assessment_instance',
        targetId: instance.id,
        correlationId: requestContext.correlationId ?? null,
        metadata: {
          classSubjectId: input.classSubjectId,
          termId: input.termId,
          assessmentTypeDefinitionId: definition.id,
          instanceNumber: instance.instanceNumber,
          gradingPolicyId: policy.id,
        },
      });

      return toInstanceView(instance);
    });
  }

  close(
    actor: AuthenticatedUser,
    instanceId: string,
    input: CloseAssessmentInstanceRequest,
    requestContext: RequestAuditContext = {}
  ): AssessmentInstanceView {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createAssessmentInstanceRepository(transaction, tenant);
      const instance = repository.findById(instanceId);
      if (!instance) {
        throw assessmentInstanceNotFound();
      }
      if (instance.status === 'CLOSED') {
        throw assessmentInstanceAlreadyClosed();
      }

      const gradedCount = createStudentAssessmentResultRepository(
        transaction,
        tenant
      ).countGradedForInstance(instanceId);
      const verdict = canCloseInstance({ hasMarks: gradedCount > 0, reason: input.reason });
      if (!verdict.ok) {
        throw closeReasonRequired();
      }

      const closed = repository.close(
        instanceId,
        { closedBy: actor.id, ...(input.reason !== undefined ? { reason: input.reason } : {}) },
        this.now().toISOString()
      );
      if (!closed) {
        throw assessmentInstanceNotFound();
      }

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'ASSESSMENT_INSTANCE_CLOSE',
        targetType: 'assessment_instance',
        targetId: instanceId,
        correlationId: requestContext.correlationId ?? null,
        metadata: { reason: input.reason ?? null, gradedCount },
      });

      return toInstanceView(closed);
    });
  }

  /** Resolves the published policy for the class-subject's level scope. */
  private resolvePolicyForClassSubject(
    actor: AuthenticatedUser,
    classroomId: string,
    subjectId: string
  ) {
    const tenant = createTenantContext(actor.schoolId);
    const classroom = requireClassroom(this.db, tenant, classroomId);
    const resolution = this.gradingPolicyService.resolve(actor, classroom.classLevelId, subjectId);
    if (!resolution.resolved) {
      throw gradingPolicyNotResolved();
    }
    return resolution.resolved.policy;
  }
}

function requireClassroom(db: EduTrackDatabase, tenant: TenantContext, classroomId: string) {
  const classroom = createClassroomRepository(db, tenant).findById(classroomId);
  if (!classroom) {
    throw classSubjectNotFound();
  }
  return classroom;
}

function toInstanceView(instance: {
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
  recordVersion: number;
}): AssessmentInstanceView {
  return {
    id: instance.id,
    schoolId: instance.schoolId,
    classSubjectId: instance.classSubjectId,
    termId: instance.termId,
    assessmentTypeDefinitionId: instance.assessmentTypeDefinitionId,
    gradingPolicyId: instance.gradingPolicyId,
    instanceNumber: instance.instanceNumber,
    label: instance.label,
    status: instance.status,
    createdBy: instance.createdBy,
    closedBy: instance.closedBy,
    closedAt: instance.closedAt,
    closeReason: instance.closeReason,
    createdAt: instance.createdAt,
    updatedAt: instance.updatedAt,
    recordVersion: instance.recordVersion,
  };
}
