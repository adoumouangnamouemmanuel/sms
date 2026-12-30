import {
  createAssessmentInstanceRepository,
  createAuditLogRepository,
  createClassEnrollmentRepository,
  createClassroomRepository,
  createClassSubjectRepository,
  createGradeSubmissionRepository,
  createStudentAssessmentResultRepository,
  createStudentRepository,
  createSubjectRepository,
  createTeacherRepository,
  createTenantContext,
  withTransaction,
  type EduTrackDatabase,
  type GradeSubmissionRecord,
  type StudentRecord,
} from '@edutrack/db';
import { can, evaluateCompleteness, outOfRangeMarks } from '@edutrack/domain';
import type { GetOrCreateSubmissionRequest, SubmissionDashboardRow, SubmissionView } from '@edutrack/shared';
import type { AuthenticatedUser, RequestAuditContext } from '../auth/index.js';
import type { GradingPolicyService } from '../configuration/grading-policy.service.js';
import {
  classSubjectNotFound,
  gradingPolicyNotResolved,
  gradesForbidden,
  submissionIncomplete,
  submissionInvalidTransition,
  submissionNotEditable,
  submissionNotFound,
  submissionReasonRequired,
} from './grades.errors.js';

/**
 * Phase 5.7 teacher submission (roadmap §11.7).
 *
 * One submission per term × class-subject. `getOrCreate` snapshots the
 * assigned teacher at creation (an assignment change never re-points an
 * in-flight submission). `submit` re-runs the policy-aware completeness
 * engine (11.6) on the backend - never trusting the client - then flips
 * DRAFT -> SUBMITTED in a transaction with an audit event. Submitting an
 * already-SUBMITTED submission is idempotent (retry-safe); any other state
 * rejects the transition.
 */
export class SubmissionsService {
  constructor(
    private readonly db: EduTrackDatabase,
    private readonly gradingPolicyService: GradingPolicyService
  ) {}

  getOrCreate(
    actor: AuthenticatedUser,
    input: GetOrCreateSubmissionRequest,
    requestContext: RequestAuditContext = {}
  ): SubmissionView {
    if (!can(actor.role, 'grades.submissions.ensure') || !can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createGradeSubmissionRepository(transaction, tenant);
      const existing = repository.findByTermClassSubject(input.termId, input.classSubjectId);

      if (existing) {
        return toView(existing);
      }

      const classSubject = createClassSubjectRepository(transaction, tenant).findById(
        input.classSubjectId
      );
      if (!classSubject) {
        throw classSubjectNotFound();
      }

      const created = repository.create({
        termId: input.termId,
        classSubjectId: input.classSubjectId,
        teacherId: classSubject.teacherId,
      });

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'GRADE_SUBMISSION_CREATE',
        targetType: 'grade_submission',
        targetId: created.id,
        correlationId: requestContext.correlationId ?? null,
        metadata: {
          termId: input.termId,
          classSubjectId: input.classSubjectId,
          teacherId: created.teacherId,
        },
      });

      return toView(created);
    });
  }

  get(actor: AuthenticatedUser, submissionId: string): SubmissionView {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);
    const submission = createGradeSubmissionRepository(this.db, tenant).findById(submissionId);

    if (!submission) {
      throw submissionNotFound();
    }

    return toView(submission);
  }

  submit(
    actor: AuthenticatedUser,
    submissionId: string,
    requestContext: RequestAuditContext = {}
  ): SubmissionView {
    if (!can(actor.role, 'grades.submission.submit') || !can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createGradeSubmissionRepository(transaction, tenant);
      const submission = repository.findById(submissionId);

      if (!submission) {
        throw submissionNotFound();
      }

      // Retry-safe idempotency: a repeated submit of an already-submitted
      // submission returns the current state without touching it.
      if (submission.status === 'SUBMITTED') {
        return toView(submission);
      }

      // DRAFT is the normal entry point; RETURNED and REOPENED mean the
      // teacher is resubmitting after corrections.
      if (
        submission.status !== 'DRAFT' &&
        submission.status !== 'RETURNED' &&
        submission.status !== 'REOPENED'
      ) {
        throw submissionNotEditable();
      }

      this.assertComplete(actor, submission);

      const submittedAt = new Date().toISOString();
      const isResubmission =
        submission.status === 'RETURNED' || submission.status === 'REOPENED';
      const previousStatus = submission.status;

      const updated = isResubmission
        ? repository.markResubmitted(submissionId, actor.id, submittedAt)
        : repository.markSubmitted(submissionId, actor.id, submittedAt);

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: isResubmission ? 'GRADE_SUBMISSION_RESUBMIT' : 'GRADE_SUBMISSION_SUBMIT',
        targetType: 'grade_submission',
        targetId: submissionId,
        correlationId: requestContext.correlationId ?? null,
        metadata: {
          termId: submission.termId,
          classSubjectId: submission.classSubjectId,
          submittedAt,
          previousStatus,
          isResubmission,
        },
      });

      return toView(updated);
    });
  }

  // ---------------------------------------------------------------------------
  // SchoolMaster actions (roadmap §11.9-§11.11)
  // ---------------------------------------------------------------------------

  /**
   * §11.9 Return: SUBMITTED → RETURNED. SchoolMaster provides a reason;
   * the teacher sees it and editing is re-enabled.
   */
  returnSubmission(
    actor: AuthenticatedUser,
    submissionId: string,
    reason: string,
    requestContext: RequestAuditContext = {}
  ): SubmissionView {
    if (!can(actor.role, 'grades.submission.validate')) {
      throw gradesForbidden();
    }
    if (!reason || reason.trim().length < 3) {
      throw submissionReasonRequired();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createGradeSubmissionRepository(transaction, tenant);
      const submission = repository.findById(submissionId);
      if (!submission) throw submissionNotFound();
      if (submission.status !== 'SUBMITTED') {
        throw submissionInvalidTransition(submission.status, 'RETURNED');
      }

      const returnedAt = new Date().toISOString();
      const updated = repository.markReturned(submissionId, actor.id, returnedAt, reason.trim());

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'GRADE_SUBMISSION_RETURN',
        targetType: 'grade_submission',
        targetId: submissionId,
        correlationId: requestContext.correlationId ?? null,
        metadata: { reason: reason.trim(), previousStatus: 'SUBMITTED' },
      });

      return toView(updated);
    });
  }

  /**
   * §11.10 Validate: SUBMITTED → VALIDATED. Grades become authoritative
   * input for Phase 6 transcript computation.
   */
  validateSubmission(
    actor: AuthenticatedUser,
    submissionId: string,
    requestContext: RequestAuditContext = {}
  ): SubmissionView {
    if (!can(actor.role, 'grades.submission.validate')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createGradeSubmissionRepository(transaction, tenant);
      const submission = repository.findById(submissionId);
      if (!submission) throw submissionNotFound();
      if (submission.status !== 'SUBMITTED') {
        throw submissionInvalidTransition(submission.status, 'VALIDATED');
      }

      const validatedAt = new Date().toISOString();
      const updated = repository.markValidated(submissionId, actor.id, validatedAt);

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'GRADE_SUBMISSION_VALIDATE',
        targetType: 'grade_submission',
        targetId: submissionId,
        correlationId: requestContext.correlationId ?? null,
        metadata: { validatedAt, previousStatus: 'SUBMITTED' },
      });

      return toView(updated);
    });
  }

  /**
   * §11.11 Reopen: VALIDATED → REOPENED → SUBMITTED. Authorized SchoolMaster
   * with mandatory reason. Teacher regains editing access.
   */
  reopenSubmission(
    actor: AuthenticatedUser,
    submissionId: string,
    reason: string,
    requestContext: RequestAuditContext = {}
  ): SubmissionView {
    if (!can(actor.role, 'grades.submission.validate')) {
      throw gradesForbidden();
    }
    if (!reason || reason.trim().length < 3) {
      throw submissionReasonRequired();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const repository = createGradeSubmissionRepository(transaction, tenant);
      const submission = repository.findById(submissionId);
      if (!submission) throw submissionNotFound();
      if (submission.status !== 'VALIDATED') {
        throw submissionInvalidTransition(submission.status, 'REOPENED');
      }

      const reopenedAt = new Date().toISOString();
      const updated = repository.markReopened(submissionId, actor.id, reopenedAt, reason.trim());

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'GRADE_SUBMISSION_REOPEN',
        targetType: 'grade_submission',
        targetId: submissionId,
        correlationId: requestContext.correlationId ?? null,
        metadata: { reason: reason.trim(), previousStatus: 'VALIDATED' },
      });

      return toView(updated);
    });
  }

  /**
   * §11.8 Validation dashboard: list all class-subjects for the current term
   * with submission status, teacher, coverage counts, and warnings.
   */
  listForSchoolMaster(
    actor: AuthenticatedUser,
    termId: string
  ): SubmissionDashboardRow[] {
    if (!can(actor.role, 'grades.submission.validate')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    const classSubjects = createClassSubjectRepository(this.db, tenant).list({});
    const classrooms = createClassroomRepository(this.db, tenant).list({});
    const classroomMap = new Map(classrooms.map((c) => [c.id, c] as const));

    const subjectRepo = createSubjectRepository(this.db, tenant);
    const teacherRepo = createTeacherRepository(this.db, tenant);
    // Pre-fetch all subjects and teachers for name resolution.
    const allSubjects = subjectRepo.list();
    const subjectMap = new Map(allSubjects.map((s) => [s.id, s] as const));
    const allTeachers = teacherRepo.list();
    const teacherMap = new Map(allTeachers.map((t) => [t.id, t] as const));

    const submissions = createGradeSubmissionRepository(this.db, tenant).listByTerm(termId);
    const submissionByClassSubject = new Map(
      submissions.map((s) => [s.classSubjectId, s] as const)
    );

    const instanceRepo = createAssessmentInstanceRepository(this.db, tenant);
    const resultsRepo = createStudentAssessmentResultRepository(this.db, tenant);
    const enrollmentRepo = createClassEnrollmentRepository(this.db, tenant);

    const rows: SubmissionDashboardRow[] = [];

    for (const cs of classSubjects) {
      const classroom = classroomMap.get(cs.classroomId);
      const sub = submissionByClassSubject.get(cs.id);
      const subject = subjectMap.get(cs.subjectId);
      const teacher = cs.teacherId ? teacherMap.get(cs.teacherId) : undefined;

      const enrollments = enrollmentRepo.list({
        classroomId: cs.classroomId,
        status: 'ACTIVE',
        limit: 500,
      });
      const studentCount = enrollments.length;

      const instances = sub
        ? instanceRepo.listForClassSubjectTerm(cs.id, termId)
        : [];
      const instanceCount = instances.length;

      let gradedCellCount = 0;
      const totalCellCount = studentCount * instanceCount;
      for (const instance of instances) {
        const instanceResults = resultsRepo.listForInstance(instance.id);
        gradedCellCount += instanceResults.filter((r) => r.state === 'GRADED').length;
      }

      const teacherFullName = teacher
        ? `${teacher.firstName} ${teacher.lastName}`
        : null;

      rows.push({
        submissionId: sub?.id ?? null,
        classSubjectId: cs.id,
        classroomId: cs.classroomId,
        classroomName: classroom?.name ?? null,
        classroomCode: classroom?.code ?? '',
        subjectId: cs.subjectId,
        subjectCode: subject?.code ?? '',
        subjectName: subject?.name ?? '',
        teacherName: teacherFullName,
        coefficient: cs.coefficient,
        submissionStatus: sub?.status ?? null,
        submittedAt: sub?.submittedAt ?? null,
        validatedAt: sub?.validatedAt ?? null,
        returnedAt: sub?.returnedAt ?? null,
        studentCount,
        instanceCount,
        gradedCellCount,
        totalCellCount,
      });
    }

    return rows;
  }

  /**
   * Backend completeness re-check (roadmap §11.6): occurrence windows,
   * required singles, per-student cell coverage and mark range validity are
   * re-evaluated from the pinned policy + persisted instances + results.
   * Blocking reasons are machine-readable and counted, never generic.
   */
  private assertComplete(actor: AuthenticatedUser, submission: GradeSubmissionRecord): void {
    const tenant = createTenantContext(actor.schoolId);
    const classSubject = createClassSubjectRepository(this.db, tenant).findById(
      submission.classSubjectId
    );
    if (!classSubject) {
      throw classSubjectNotFound();
    }
    const classroom = createClassroomRepository(this.db, tenant).findById(classSubject.classroomId);
    if (!classroom) {
      throw classSubjectNotFound();
    }

    const resolution = this.gradingPolicyService.resolve(
      actor,
      classroom.classLevelId,
      classSubject.subjectId
    );
    if (!resolution.resolved) {
      throw gradingPolicyNotResolved();
    }

    const policy = resolution.resolved.policy;
    const instances = createAssessmentInstanceRepository(this.db, tenant).listForClassSubjectTerm(
      submission.classSubjectId,
      submission.termId
    );

    // Roster: active enrollments ordered by name (same order as the grid).
    const enrollments = createClassEnrollmentRepository(this.db, tenant).list({
      classroomId: classroom.id,
      status: 'ACTIVE',
      limit: 500,
    });
    const studentsById = new Map(
      createStudentRepository(this.db, tenant)
        .findByIds(enrollments.map((enrollment) => enrollment.studentId))
        .map((student) => [student.id, student] as const)
    );
    const roster = enrollments
      .map((enrollment) => studentsById.get(enrollment.studentId))
      .filter((student): student is StudentRecord => student !== undefined)
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr'));

    const resultsRepository = createStudentAssessmentResultRepository(this.db, tenant);
    const students = roster.map((student) => ({
      id: student.id,
      results: instances.flatMap((instance) =>
        resultsRepository
          .listForInstance(instance.id)
          .filter((row) => row.studentId === student.id)
          .map((row) => ({
            instanceId: instance.id,
            state: row.state,
            resultHundredths: row.resultHundredths,
          }))
      ),
    }));

    const definitions = policy.assessmentTypes.filter(
      (type): type is typeof type & { id: string } => type.id !== undefined
    );

    const verdict = evaluateCompleteness({
      assessmentTypes: definitions.map((type) => ({
        definitionId: type.id,
        name: type.name,
        shortName: type.shortName,
        occurrenceMode: type.occurrenceMode,
        minOccurrences: type.minOccurrences,
        maxOccurrences: type.maxOccurrences,
        required: type.required,
      })),
      instances: instances.map((instance) => ({
        id: instance.id,
        assessmentTypeDefinitionId: instance.assessmentTypeDefinitionId,
        status: instance.status,
      })),
      students,
    });

    const reasons = [...verdict.blockingReasons.map((reason) => reason.message)];

    // Range validity: every graded mark must sit within the policy scale.
    const marksByDefinitionId = new Map<string, number[]>();
    for (const instance of instances) {
      for (const row of resultsRepository.listForInstance(instance.id)) {
        if (row.state !== 'GRADED' || row.resultHundredths === null) {
          continue;
        }
        const marks = marksByDefinitionId.get(instance.assessmentTypeDefinitionId) ?? [];
        marks.push(row.resultHundredths);
        marksByDefinitionId.set(instance.assessmentTypeDefinitionId, marks);
      }
    }
    const rangeIssues = outOfRangeMarks(
      definitions.map((type) => ({ definitionId: type.id, scaleMax: type.scaleMax })),
      marksByDefinitionId
    );
    if (rangeIssues.length > 0) {
      reasons.push(
        `${String(rangeIssues.length)} note(s) hors de l'échelle maximale de la politique.`
      );
    }

    if (reasons.length > 0) {
      throw submissionIncomplete(reasons);
    }
  }
}

function toView(row: GradeSubmissionRecord): SubmissionView {
  return {
    id: row.id,
    schoolId: row.schoolId,
    termId: row.termId,
    classSubjectId: row.classSubjectId,
    teacherId: row.teacherId,
    status: row.status,
    submittedAt: row.submittedAt,
    submittedBy: row.submittedBy,
    validatedAt: row.validatedAt,
    validatedBy: row.validatedBy,
    returnedAt: row.returnedAt,
    returnedBy: row.returnedBy,
    returnReason: row.returnReason,
    reopenedAt: row.reopenedAt,
    reopenedBy: row.reopenedBy,
    reopenReason: row.reopenReason,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    recordVersion: row.recordVersion,
  };
}
