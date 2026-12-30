import { z } from 'zod';

/**
 * Phase 5 - assessment data model (roadmap §11.0-§11.3, rebuilt).
 *
 * Transport types shared by the API and the web UI for the neutral
 * assessment-instance + student-assessment-result model resolved against a
 * published grading policy. This replaces the legacy single-result model:
 * `submission_result` never exists on this branch.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Lifecycle of one administered assessment instance (Devoir 1, Composition...). */
export const ASSESSMENT_INSTANCE_STATUSES = ['OPEN', 'CLOSED'] as const;
export type AssessmentInstanceStatus = (typeof ASSESSMENT_INSTANCE_STATUSES)[number];

/**
 * One student's result for one assessment instance (AGENTS.md §9.1).
 * Zero is a valid grade and never means missing; only GRADED carries a value.
 */
export const STUDENT_RESULT_STATES = [
  'GRADED',
  'MISSING',
  'ABSENT',
  'EXCUSED',
  'NOT_APPLICABLE',
] as const;
export type StudentResultState = (typeof STUDENT_RESULT_STATES)[number];

// ---------------------------------------------------------------------------
// Assessment instances (roadmap §11.2)
// ---------------------------------------------------------------------------

export const assessmentInstanceViewSchema = z.object({
  id: z.uuid(),
  schoolId: z.uuid(),
  classSubjectId: z.uuid(),
  termId: z.uuid(),
  assessmentTypeDefinitionId: z.uuid(),
  gradingPolicyId: z.uuid(),
  instanceNumber: z.number().int().min(1),
  label: z.string().min(1),
  status: z.enum(ASSESSMENT_INSTANCE_STATUSES),
  createdBy: z.uuid().nullable(),
  closedBy: z.uuid().nullable(),
  closedAt: z.string().nullable(),
  closeReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  recordVersion: z.number().int().min(0),
});

export const createAssessmentInstanceRequestSchema = z.object({
  classSubjectId: z.uuid(),
  termId: z.uuid(),
  assessmentTypeDefinitionId: z.uuid(),
});

export const createAssessmentInstanceResponseSchema = z.object({
  instance: assessmentInstanceViewSchema,
});

export const listAssessmentInstancesQuerySchema = z.object({
  classSubjectId: z.uuid(),
  termId: z.uuid(),
});

export const listAssessmentInstancesResponseSchema = z.object({
  instances: z.array(assessmentInstanceViewSchema),
});

export const closeAssessmentInstanceRequestSchema = z.object({
  /** Required once marks exist; optional when the instance is still empty. */
  reason: z.string().trim().min(3).optional(),
});

// ---------------------------------------------------------------------------
// Student assessment results (roadmap §11.3)
// ---------------------------------------------------------------------------

export const studentAssessmentResultRowSchema = z.object({
  /**
   * Optional: the route URL already identifies the instance; the service
   * ignores this field and uses the URL id (single source of truth).
   */
  instanceId: z.uuid().optional(),
  studentId: z.uuid(),
  state: z.enum(STUDENT_RESULT_STATES),
  /** Integer hundredths; required when state = GRADED (zero is valid). */
  resultHundredths: z.number().int().min(0).max(2000).nullable(),
  /** Optimistic concurrency: omit for a new row, send the loaded value otherwise. */
  recordVersion: z.number().int().min(0).optional(),
});

export const saveAssessmentResultsRequestSchema = z.object({
  results: z.array(studentAssessmentResultRowSchema).min(1).max(200),
});

export const studentAssessmentResultViewSchema = z.object({
  id: z.uuid(),
  instanceId: z.uuid(),
  studentId: z.uuid(),
  state: z.enum(STUDENT_RESULT_STATES),
  resultHundredths: z.number().int().min(0).max(2000).nullable(),
  enteredBy: z.uuid().nullable(),
  enteredAt: z.string().nullable(),
  recordVersion: z.number().int().min(0),
});

export const saveAssessmentResultsResponseSchema = z.object({
  results: z.array(studentAssessmentResultViewSchema),
});

// ---------------------------------------------------------------------------
// Grade submission (roadmap §11.7) - DRAFT -> SUBMITTED with backend locks
// ---------------------------------------------------------------------------

/** Lifecycle of one teacher submission for a term + class-subject. */
export const GRADE_SUBMISSION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'VALIDATED',
  'RETURNED',
  'REOPENED',
] as const;
export type GradeSubmissionStatus = (typeof GRADE_SUBMISSION_STATUSES)[number];

export const getOrCreateSubmissionRequestSchema = z.object({
  classSubjectId: z.uuid(),
  termId: z.uuid(),
});

export const submissionViewSchema = z.object({
  id: z.uuid(),
  schoolId: z.uuid(),
  termId: z.uuid(),
  classSubjectId: z.uuid(),
  /** The assigned teacher, snapshotted at creation (never re-pointed); null when none. */
  teacherId: z.uuid().nullable(),
  status: z.enum(GRADE_SUBMISSION_STATUSES),
  submittedAt: z.string().nullable(),
  submittedBy: z.uuid().nullable(),
  validatedAt: z.string().nullable(),
  validatedBy: z.uuid().nullable(),
  returnedAt: z.string().nullable(),
  returnedBy: z.uuid().nullable(),
  returnReason: z.string().nullable(),
  reopenedAt: z.string().nullable(),
  reopenedBy: z.uuid().nullable(),
  reopenReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  recordVersion: z.number().int().min(0),
});

export const getOrCreateSubmissionResponseSchema = z.object({
  submission: submissionViewSchema,
});

export const submitSubmissionResponseSchema = z.object({
  submission: submissionViewSchema,
});

export const submissionQuerySchema = z.object({
  classSubjectId: z.uuid(),
  termId: z.uuid(),
});

export const getSubmissionResponseSchema = z.object({
  submission: submissionViewSchema.nullable(),
});

export type GradeSubmissionStatusType = GradeSubmissionStatus;
export type SubmissionView = z.infer<typeof submissionViewSchema>;
export type GetOrCreateSubmissionRequest = z.infer<typeof getOrCreateSubmissionRequestSchema>;

// ---------------------------------------------------------------------------
// Submission actions (roadmap §11.9-§11.11)
// ---------------------------------------------------------------------------

export const returnSubmissionRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Le motif du retour est requis.'),
});

export const reopenSubmissionRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Le motif de la réouverture est requis.'),
});

/** A summary row for the SchoolMaster validation dashboard (§11.8). */
export const submissionDashboardRowSchema = z.object({
  submissionId: z.uuid().nullable(),
  classSubjectId: z.uuid(),
  classroomId: z.uuid(),
  classroomName: z.string().nullable(),
  classroomCode: z.string(),
  subjectId: z.uuid(),
  subjectCode: z.string(),
  subjectName: z.string(),
  teacherName: z.string().nullable(),
  coefficient: z.number().int().min(1),
  submissionStatus: z.enum(GRADE_SUBMISSION_STATUSES).nullable(),
  submittedAt: z.string().nullable(),
  validatedAt: z.string().nullable(),
  returnedAt: z.string().nullable(),
  studentCount: z.number().int().min(0),
  instanceCount: z.number().int().min(0),
  gradedCellCount: z.number().int().min(0),
  totalCellCount: z.number().int().min(0),
});

export type ReturnSubmissionRequest = z.infer<typeof returnSubmissionRequestSchema>;
export type ReopenSubmissionRequest = z.infer<typeof reopenSubmissionRequestSchema>;
export type SubmissionDashboardRow = z.infer<typeof submissionDashboardRowSchema>;

// ---------------------------------------------------------------------------
// Grade context (roadmap §11.1) - the Phase 4 gate 10.6 bridge
// ---------------------------------------------------------------------------

export const gradeContextQuerySchema = z.object({
  classroomId: z.uuid(),
  subjectId: z.uuid(),
  termId: z.uuid(),
});

/** One row of the roster the teacher grades. */
export const gradeContextRosterRowSchema = z.object({
  studentId: z.uuid(),
  studentCode: z.string().min(1),
  studentName: z.string().min(1),
});

/** An assessment type with its current instances for this class-subject+term. */
export const gradeContextAssessmentTypeSchema = z.object({
  definitionId: z.uuid(),
  name: z.string(),
  shortName: z.string(),
  scaleMax: z.number().int().min(1),
  occurrenceMode: z.enum(['SINGLE', 'REPEATABLE']),
  minOccurrences: z.number().int().min(0),
  maxOccurrences: z.number().int().min(0),
  required: z.boolean(),
  teacherCanCreateInstances: z.boolean(),
  instances: z.array(
    z.object({
      id: z.uuid(),
      instanceNumber: z.number().int().min(1),
      label: z.string(),
      status: z.enum(ASSESSMENT_INSTANCE_STATUSES),
    })
  ),
});

export const gradeContextResponseSchema = z.object({
  classroom: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string().nullable(),
  }),
  subject: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
  }),
  classSubjectId: z.uuid(),
  coefficient: z.number().int().min(1),
  isRequired: z.boolean(),
  policy: z.object({
    id: z.uuid(),
    name: z.string(),
    version: z.number().int(),
    scaleMax: z.number().int(),
    passThreshold: z.number().int(),
    decimalPrecision: z.number().int(),
    roundingMode: z.enum(['HALF_UP', 'TRUNCATE']),
    matchedScope: z.enum(['SCHOOL_DEFAULT', 'LEVEL', 'LEVEL_SUBJECT']),
    /**
     * Derived-result definitions and the subject-result inputs: the grid's
     * read-only preview columns are computed in the UI with the SAME domain
     * engine as the backend (roadmap §11.5) - never re-implemented.
     */
    derivedResults: z.array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        shortName: z.string().min(1),
        operation: z.enum(['MEAN']),
        sourceDefinitionIds: z.array(z.string().min(1)).min(1),
        precision: z.number().int(),
        roundingMode: z.enum(['HALF_UP', 'TRUNCATE']),
      })
    ),
    subjectResult: z.object({
      name: z.string().min(1),
      shortName: z.string().min(1),
      precision: z.number().int(),
      roundingMode: z.enum(['HALF_UP', 'TRUNCATE']),
      inputs: z
        .array(
          z.object({
            sourceDefinitionId: z.string().min(1),
            weight: z.number().int().min(1),
          })
        )
        .min(1),
    }),
  }),
  assessmentTypes: z.array(gradeContextAssessmentTypeSchema),
  roster: z.array(gradeContextRosterRowSchema),
  /** True when the scope resolves to a published policy; false otherwise. */
  configured: z.boolean(),
  /** The submission lock for this term × class-subject, when one exists. */
  submission: submissionViewSchema.nullable(),
});

export type GradeContextQuery = z.infer<typeof gradeContextQuerySchema>;
export type AssessmentInstanceView = z.infer<typeof assessmentInstanceViewSchema>;
export type CreateAssessmentInstanceRequest = z.infer<typeof createAssessmentInstanceRequestSchema>;
export type CloseAssessmentInstanceRequest = z.infer<typeof closeAssessmentInstanceRequestSchema>;
export type StudentAssessmentResultRow = z.infer<typeof studentAssessmentResultRowSchema>;
export type StudentAssessmentResultView = z.infer<typeof studentAssessmentResultViewSchema>;
export type SaveAssessmentResultsRequest = z.infer<typeof saveAssessmentResultsRequestSchema>;
export type GradeContextResponse = z.infer<typeof gradeContextResponseSchema>;
