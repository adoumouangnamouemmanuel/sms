export type GradesErrorCode =
  | 'ASSESSMENT_INSTANCE_NOT_FOUND'
  | 'ASSESSMENT_INSTANCE_ALREADY_CLOSED'
  | 'ASSESSMENT_INSTANCE_MAXIMUM_REACHED'
  | 'ASSESSMENT_INSTANCE_SINGLE_EXISTS'
  | 'ASSESSMENT_TYPE_NOT_FOUND'
  | 'CLASS_SUBJECT_NOT_FOUND'
  | 'CLOSE_REASON_REQUIRED'
  | 'FORBIDDEN'
  | 'GRADING_POLICY_NOT_RESOLVED'
  | 'RESULT_STALE_VERSION'
  | 'RESULT_STATE_VALUE_MISMATCH'
  | 'STUDENT_NOT_ENROLLED'
  | 'GRADES_FAILED';

/** Public-safe grades error with a stable API code. */
export class GradesServiceError extends Error {
  constructor(
    readonly code: GradesErrorCode,
    readonly statusCode: number,
    readonly publicMessage: string
  ) {
    super(publicMessage);
    this.name = 'GradesServiceError';
  }
}

export function gradesForbidden() {
  return new GradesServiceError(
    'FORBIDDEN',
    403,
    "Vous n'êtes pas autorisé à accéder à la saisie des notes."
  );
}

export function classSubjectNotFound() {
  return new GradesServiceError(
    'CLASS_SUBJECT_NOT_FOUND',
    404,
    'Affectation classe/matière introuvable.'
  );
}

export function gradingPolicyNotResolved() {
  return new GradesServiceError(
    'GRADING_POLICY_NOT_RESOLVED',
    409,
    "Aucune politique de notation publiée ne couvre ce niveau. Configurez la politique par défaut de l'école pour débloquer la saisie des notes."
  );
}

export function assessmentTypeNotFound() {
  return new GradesServiceError('ASSESSMENT_TYPE_NOT_FOUND', 404, 'Type d’évaluation introuvable.');
}

export function assessmentInstanceNotFound() {
  return new GradesServiceError('ASSESSMENT_INSTANCE_NOT_FOUND', 404, 'Évaluation introuvable.');
}

export function assessmentInstanceSingleExists() {
  return new GradesServiceError(
    'ASSESSMENT_INSTANCE_SINGLE_EXISTS',
    409,
    'Ce type d’évaluation n’accepte qu’une seule instance.'
  );
}

export function assessmentInstanceMaximumReached() {
  return new GradesServiceError(
    'ASSESSMENT_INSTANCE_MAXIMUM_REACHED',
    409,
    'Le nombre maximal d’évaluations de ce type est atteint.'
  );
}

export function closeReasonRequired() {
  return new GradesServiceError(
    'CLOSE_REASON_REQUIRED',
    422,
    'Un motif est requis pour clôturer une évaluation contenant déjà des notes.'
  );
}

export function assessmentInstanceAlreadyClosed() {
  return new GradesServiceError(
    'ASSESSMENT_INSTANCE_ALREADY_CLOSED',
    409,
    'Cette évaluation est déjà clôturée.'
  );
}

export function resultStateValueMismatch() {
  return new GradesServiceError(
    'RESULT_STATE_VALUE_MISMATCH',
    422,
    'Une note saisie doit avoir une valeur (0 est une note valide) ; un état autre que Noté ne porte pas de valeur.'
  );
}

export function resultStaleVersion() {
  return new GradesServiceError(
    'RESULT_STALE_VERSION',
    409,
    'Les notes ont été modifiées par un autre utilisateur. Rechargez avant de réenregistrer.'
  );
}

export function studentNotEnrolled() {
  return new GradesServiceError(
    'STUDENT_NOT_ENROLLED',
    422,
    'Un élève de la liste n’est pas inscrit dans cette classe.'
  );
}
