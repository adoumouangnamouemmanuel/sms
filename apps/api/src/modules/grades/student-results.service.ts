import {
  createAssessmentInstanceRepository,
  createAuditLogRepository,
  createClassEnrollmentRepository,
  createClassSubjectRepository,
  createClassroomRepository,
  createGradeSubmissionRepository,
  createStudentAssessmentResultRepository,
  createStudentRepository,
  createTenantContext,
  withTransaction,
  type EduTrackDatabase,
  type StudentRecord,
} from '@edutrack/db';
import { can, validateResultRow } from '@edutrack/domain';
import type { SaveAssessmentResultsRequest, StudentAssessmentResultView } from '@edutrack/shared';
import type { AuthenticatedUser, RequestAuditContext } from '../auth/index.js';
import type { GradingPolicyService } from '../configuration/grading-policy.service.js';
import {
  assessmentInstanceNotFound,
  classSubjectNotFound,
  gradingPolicyNotResolved,
  gradesForbidden,
  resultStaleVersion,
  resultStateValueMismatch,
  studentNotEnrolled,
  submissionLocked,
} from './grades.errors.js';

/**
 * Phase 5.1 student assessment results (roadmap §11.3). A batch save is
 * scoped to the instance's class-subject + term, limited to students actively
 * enrolled in that classroom, and each updated row uses optimistic
 * concurrency. Zero is a valid stored grade (AGENTS.md §9.1): the domain
 * `validateResultRow` enforces that only GRADED carries a value.
 */
export class StudentResultsService {
  constructor(
    private readonly db: EduTrackDatabase,
    private readonly gradingPolicyService: GradingPolicyService
  ) {}

  list(
    actor: AuthenticatedUser,
    instanceId: string
  ): {
    roster: { studentId: string; studentCode: string; studentName: string }[];
    results: StudentAssessmentResultView[];
  } {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);
    const instance = createAssessmentInstanceRepository(this.db, tenant).findById(instanceId);
    if (!instance) {
      throw assessmentInstanceNotFound();
    }

    const classSubject = createClassSubjectRepository(this.db, tenant).findById(
      instance.classSubjectId
    );
    if (!classSubject) {
      throw classSubjectNotFound();
    }
    const classroom = createClassroomRepository(this.db, tenant).findById(classSubject.classroomId);
    if (!classroom) {
      throw classSubjectNotFound();
    }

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
    const resultsByStudent = new Map(
      createStudentAssessmentResultRepository(this.db, tenant)
        .listForInstance(instanceId)
        .map((row) => [row.studentId, row] as const)
    );

    const roster = enrollments
      .map((enrollment) => studentsById.get(enrollment.studentId))
      .filter((student): student is StudentRecord => student !== undefined)
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr'))
      .map((student) => ({
        studentId: student.id,
        studentCode: student.code,
        studentName: `${student.lastName} ${student.firstName}`.trim(),
      }));

    const results = roster
      .map((row) => resultsByStudent.get(row.studentId))
      .filter((result): result is NonNullable<typeof result> => result !== undefined)
      .map((result) => ({
        id: result.id,
        instanceId: result.assessmentInstanceId,
        studentId: result.studentId,
        state: result.state,
        resultHundredths: result.resultHundredths,
        enteredBy: result.enteredBy,
        enteredAt: result.enteredAt,
        recordVersion: result.recordVersion,
      }));

    return { roster, results };
  }

  save(
    actor: AuthenticatedUser,
    instanceId: string,
    input: SaveAssessmentResultsRequest,
    requestContext: RequestAuditContext = {}
  ): StudentAssessmentResultView[] {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    return withTransaction(this.db, (transaction) => {
      const instance = createAssessmentInstanceRepository(transaction, tenant).findById(instanceId);
      if (!instance) {
        throw assessmentInstanceNotFound();
      }

      const classSubject = createClassSubjectRepository(transaction, tenant).findById(
        instance.classSubjectId
      );
      if (!classSubject) {
        throw classSubjectNotFound();
      }
      const classroom = createClassroomRepository(transaction, tenant).findById(
        classSubject.classroomId
      );
      if (!classroom) {
        throw classSubjectNotFound();
      }

      // The published policy must still cover the scope (configuration edits
      // cannot strand official results under an orphaned policy).
      const resolution = this.gradingPolicyService.resolve(
        actor,
        classroom.classLevelId,
        classSubject.subjectId
      );
      if (!resolution.resolved) {
        throw gradingPolicyNotResolved();
      }

      // Teacher editing is locked once the submission leaves DRAFT
      // (roadmap §11.7): results cannot drift under a submitted lifecycle.
      const submission = createGradeSubmissionRepository(
        transaction,
        tenant
      ).findAnyByTermClassSubject(instance.termId, instance.classSubjectId);
      if (submission && submission.status !== 'DRAFT') {
        throw submissionLocked();
      }

      const enrolledIds = new Set(
        createClassEnrollmentRepository(transaction, tenant)
          .list({ classroomId: classroom.id, status: 'ACTIVE', limit: 500 })
          .map((enrollment) => enrollment.studentId)
      );
      const resultsRepository = createStudentAssessmentResultRepository(transaction, tenant);
      const saved: StudentAssessmentResultView[] = [];

      for (const row of input.results) {
        if (!enrolledIds.has(row.studentId)) {
          throw studentNotEnrolled();
        }
        const verdict = validateResultRow({
          state: row.state,
          resultHundredths: row.resultHundredths,
        });
        if (!verdict.ok) {
          throw resultStateValueMismatch();
        }

        const existing = resultsRepository.findActive(instanceId, row.studentId);
        const savedRow = resultsRepository.save({
          id: existing?.id ?? null,
          assessmentInstanceId: instanceId,
          studentId: row.studentId,
          state: row.state,
          resultHundredths: row.resultHundredths,
          enteredBy: actor.id,
          ...(existing && row.recordVersion !== undefined
            ? { expectedRecordVersion: row.recordVersion }
            : {}),
        });
        if (!savedRow) {
          throw resultStaleVersion();
        }
        saved.push({
          id: savedRow.id,
          instanceId: savedRow.assessmentInstanceId,
          studentId: savedRow.studentId,
          state: savedRow.state,
          resultHundredths: savedRow.resultHundredths,
          enteredBy: savedRow.enteredBy,
          enteredAt: savedRow.enteredAt,
          recordVersion: savedRow.recordVersion,
        });
      }

      createAuditLogRepository(transaction, tenant).createEvent({
        actorUserId: actor.id,
        action: 'STUDENT_RESULTS_SAVE',
        targetType: 'assessment_instance',
        targetId: instanceId,
        correlationId: requestContext.correlationId ?? null,
        metadata: { rows: saved.length },
      });

      return saved;
    });
  }
}
