export class GradesApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'GradesApiError';
  }
}

const GRADES_API_ERROR_MESSAGE_KEYS = {
  ASSESSMENT_INSTANCE_ALREADY_CLOSED: 'grades.errors.instanceAlreadyClosed',
  ASSESSMENT_INSTANCE_MAXIMUM_REACHED: 'grades.errors.instanceMaximumReached',
  ASSESSMENT_INSTANCE_NOT_FOUND: 'grades.errors.instanceNotFound',
  ASSESSMENT_INSTANCE_SINGLE_EXISTS: 'grades.errors.instanceSingleExists',
  ASSESSMENT_TYPE_NOT_FOUND: 'grades.errors.assessmentTypeNotFound',
  CLASS_SUBJECT_NOT_FOUND: 'grades.errors.generic',
  CLOSE_REASON_REQUIRED: 'grades.errors.closeReasonRequired',
  FORBIDDEN: 'grades.errors.forbidden',
  GRADING_POLICY_NOT_RESOLVED: 'grades.errors.policyNotResolved',
  RESULT_STALE_VERSION: 'grades.errors.resultStaleVersion',
  RESULT_STATE_VALUE_MISMATCH: 'grades.errors.resultStateValueMismatch',
  STUDENT_NOT_ENROLLED: 'grades.errors.studentNotEnrolled',
  SUBMISSION_INCOMPLETE: 'grades.errors.submissionIncomplete',
  SUBMISSION_LOCKED: 'grades.errors.submissionLocked',
  SUBMISSION_NOT_FOUND: 'grades.errors.generic',
  SUBMISSION_NOT_EDITABLE: 'grades.errors.submissionNotEditable',
  INVALID_ACCESS_TOKEN: 'grades.errors.sessionExpired',
  LOCAL_SERVICE_UNAVAILABLE: 'grades.errors.localService',
  UNKNOWN_ERROR: 'grades.errors.generic',
  VALIDATION_ERROR: 'grades.errors.validation',
} as const;

type GradesApiErrorCode = keyof typeof GRADES_API_ERROR_MESSAGE_KEYS;

export function resolveGradesErrorMessageKey(error: unknown): string {
  if (error instanceof GradesApiError && isKnownGradesApiErrorCode(error.code)) {
    return GRADES_API_ERROR_MESSAGE_KEYS[error.code];
  }
  return 'grades.errors.generic';
}

function isKnownGradesApiErrorCode(code: string): code is GradesApiErrorCode {
  return code in GRADES_API_ERROR_MESSAGE_KEYS;
}
