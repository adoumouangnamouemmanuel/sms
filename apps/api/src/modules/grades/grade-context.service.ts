import {
  createAssessmentInstanceRepository,
  createClassEnrollmentRepository,
  createClassSubjectRepository,
  createClassroomRepository,
  createGradeSubmissionRepository,
  createStudentRepository,
  createSubjectRepository,
  createTenantContext,
  type EduTrackDatabase,
  type GradeSubmissionRecord,
  type StudentRecord,
} from '@edutrack/db';
import { can } from '@edutrack/domain';
import type { GradeContextResponse, GradeContextQuery } from '@edutrack/shared';
import type { AuthenticatedUser } from '../auth/index.js';
import type { GradingPolicyService } from '../configuration/grading-policy.service.js';
import { classSubjectNotFound, gradesForbidden } from './grades.errors.js';

/**
 * Phase 5.1 grade context (roadmap §11.1, Phase 4 gate 10.5/10.6 bridge).
 *
 * Deterministically derives the grade-entry context for one class-subject +
 * term from configuration only: the class-subject assignment (coefficient,
 * required flag), the published grading policy resolved for the classroom's
 * level (school default -> level -> level + subject), the assessment types of
 * that policy, and the active enrolled roster. Nothing is cached or inferred;
 * when no published policy covers the scope, `configured` is false and the
 * caller must block grade entry with an actionable message.
 */
export class GradeContextService {
  constructor(
    private readonly db: EduTrackDatabase,
    private readonly gradingPolicyService: GradingPolicyService
  ) {}

  getContext(actor: AuthenticatedUser, query: GradeContextQuery): GradeContextResponse {
    if (!can(actor.role, 'grades.entry')) {
      throw gradesForbidden();
    }
    const tenant = createTenantContext(actor.schoolId);

    const classSubjectRepository = createClassSubjectRepository(this.db, tenant);
    const classSubject = classSubjectRepository.findByClassroomSubject(
      query.classroomId,
      query.subjectId
    );
    if (!classSubject) {
      throw classSubjectNotFound();
    }

    const classroom = createClassroomRepository(this.db, tenant).findById(query.classroomId);
    if (!classroom) {
      throw classSubjectNotFound();
    }

    // Roster: active enrollments of the classroom, ordered by student name.
    const enrollments = createClassEnrollmentRepository(this.db, tenant).list({
      classroomId: query.classroomId,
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
      .sort((a, b) => a.lastName.localeCompare(b.lastName, 'fr'))
      .map((student) => ({
        studentId: student.id,
        studentCode: student.code,
        studentName: `${student.lastName} ${student.firstName}`.trim(),
      }));

    const subject = createSubjectRepository(this.db, tenant).findById(query.subjectId);
    if (!subject) {
      throw classSubjectNotFound();
    }

    // Policy resolution: level scope of the classroom.
    const resolution = this.gradingPolicyService.resolve(
      actor,
      classroom.classLevelId,
      query.subjectId
    );
    if (!resolution.resolved) {
      return {
        classroom: { id: classroom.id, code: classroom.code, name: classroom.name },
        subject: { id: subject.id, code: subject.code, name: subject.name },
        classSubjectId: classSubject.id,
        coefficient: classSubject.coefficient,
        isRequired: classSubject.isRequired,
        policy: {
          id: '',
          name: '',
          version: 0,
          scaleMax: 0,
          passThreshold: 0,
          decimalPrecision: 0,
          roundingMode: 'HALF_UP',
          matchedScope: 'SCHOOL_DEFAULT',
          derivedResults: [],
          subjectResult: {
            name: '',
            shortName: '',
            precision: 0,
            roundingMode: 'HALF_UP',
            inputs: [],
          },
        },
        assessmentTypes: [],
        roster,
        configured: false,
        submission: null,
      };
    }

    const policy = resolution.resolved.policy;
    const instances = createAssessmentInstanceRepository(this.db, tenant).listForClassSubjectTerm(
      classSubject.id,
      query.termId
    );
    const submission = createGradeSubmissionRepository(this.db, tenant).findByTermClassSubject(
      query.termId,
      classSubject.id
    );

    return {
      classroom: { id: classroom.id, code: classroom.code, name: classroom.name },
      subject: { id: subject.id, code: subject.code, name: subject.name },
      classSubjectId: classSubject.id,
      coefficient: classSubject.coefficient,
      isRequired: classSubject.isRequired,
      policy: {
        id: policy.id,
        name: policy.name,
        version: resolution.resolved.version,
        scaleMax: policy.scaleMax,
        passThreshold: policy.passThreshold,
        decimalPrecision: policy.decimalPrecision,
        roundingMode: policy.roundingMode,
        matchedScope: resolution.resolved.matchedScope,
        derivedResults: policy.derivedResults.map((derived) => ({
          id: derived.id ?? '',
          name: derived.name,
          shortName: derived.shortName,
          operation: derived.operation,
          sourceDefinitionIds: derived.sourceDefinitionIds,
          precision: derived.precision,
          roundingMode: derived.roundingMode,
        })),
        subjectResult: {
          name: policy.subjectResult.name,
          shortName: policy.subjectResult.shortName,
          precision: policy.subjectResult.precision,
          roundingMode: policy.subjectResult.roundingMode,
          inputs: policy.subjectResult.inputs.map((input) => ({
            sourceDefinitionId: input.sourceDefinitionId,
            weight: input.weight,
          })),
        },
      },
      assessmentTypes: policy.assessmentTypes
        .filter(
          (definition): definition is typeof definition & { id: string } =>
            definition.id !== undefined
        )
        .map((definition) => ({
          definitionId: definition.id,
          name: definition.name,
          shortName: definition.shortName,
          scaleMax: definition.scaleMax,
          occurrenceMode: definition.occurrenceMode,
          minOccurrences: definition.minOccurrences,
          maxOccurrences: definition.maxOccurrences,
          required: definition.required,
          teacherCanCreateInstances: definition.teacherCanCreateInstances,
          instances: instances
            .filter((instance) => instance.assessmentTypeDefinitionId === definition.id)
            .map((instance) => ({
              id: instance.id,
              instanceNumber: instance.instanceNumber,
              label: instance.label,
              status: instance.status,
            })),
        })),
      roster,
      configured: true,
      submission: submission ? toSubmissionView(submission) : null,
    };
  }
}

function toSubmissionView(row: GradeSubmissionRecord): GradeContextResponse['submission'] {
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
