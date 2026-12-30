import type { StudentResultState } from '@edutrack/shared';

/**
 * Phase 5.6 - submission completeness engine (roadmap §11.6).
 *
 * Policy-aware completeness for one class-subject × term before a teacher may
 * submit: minimum assessment occurrences, required singles, per-student
 * result completeness and coherent states. The verdict carries machine
 * readable blocking reasons with counts ("1 devoir sur un minimum de 2",
 * "31 élèves sur 32 complets") - never a generic "incomplete" error.
 *
 * A student cell is complete when the instance has a coherent result row:
 * GRADED with a value (zero is a valid grade), or a non-graded state
 * (MISSING/ABSENT/EXCUSED/NOT_APPLICABLE) without a value. The calculation
 * effect of ABSENT/EXCUSED remains an explicit Phase 6 decision; completeness
 * only requires that the school has recorded the state.
 */

// ---------------------------------------------------------------------------
// Input shapes
// ---------------------------------------------------------------------------

export interface CompletenessAssessmentType {
  definitionId: string;
  name: string;
  /** Short label used in messages, e.g. "Devoir". */
  shortName: string;
  occurrenceMode: 'SINGLE' | 'REPEATABLE';
  minOccurrences: number;
  maxOccurrences: number;
  required: boolean;
}

export interface CompletenessInstance {
  id: string;
  assessmentTypeDefinitionId: string;
  status: 'OPEN' | 'CLOSED';
}

export interface CompletenessStudentResult {
  instanceId: string;
  state: StudentResultState;
  resultHundredths: number | null;
}

export interface CompletenessStudent {
  id: string;
  results: CompletenessStudentResult[];
}

// ---------------------------------------------------------------------------
// Verdict shapes
// ---------------------------------------------------------------------------

export type BlockingReasonCode =
  'REQUIRED_SINGLE_MISSING' | 'REPEATABLE_BELOW_MINIMUM' | 'STUDENT_CELLS_MISSING' | 'EMPTY_ROSTER';

export interface BlockingReason {
  /** Stable machine-readable code (UI maps it to i18n when needed). */
  code: BlockingReasonCode;
  /** French message with counts, e.g. "1 devoir sur un minimum de 2". */
  message: string;
}

export interface TypeCompleteness {
  definitionId: string;
  name: string;
  shortName: string;
  occurrenceMode: 'SINGLE' | 'REPEATABLE';
  currentCount: number;
  minOccurrences: number;
  maxOccurrences: number;
  required: boolean;
  /** True when this type alone does not block submission. */
  ok: boolean;
}

export interface CompletenessVerdict {
  complete: boolean;
  /** Per assessment type: instance counts vs the configured window. */
  types: TypeCompleteness[];
  /** Per student: missing cells by instance id (empty when complete). */
  missingCellsByStudent: Record<string, string[]>;
  completeStudents: number;
  totalStudents: number;
  /** Non-empty exactly when `complete` is false. */
  blockingReasons: BlockingReason[];
}

/** Pluralizes a French noun with its count: "1 devoir", "2 devoirs". */
function pluralized(shortName: string, count: number): string {
  return count > 1 ? `${shortName}s` : shortName;
}

export function evaluateCompleteness(input: {
  assessmentTypes: CompletenessAssessmentType[];
  instances: CompletenessInstance[];
  students: CompletenessStudent[];
}): CompletenessVerdict {
  const { assessmentTypes, instances, students } = input;
  const blockingReasons: BlockingReason[] = [];
  const missingCellsByStudent: Record<string, string[]> = {};

  if (students.length === 0) {
    return {
      complete: false,
      types: assessmentTypes.map((type) => toTypeCompleteness(type, 0)),
      missingCellsByStudent,
      completeStudents: 0,
      totalStudents: 0,
      blockingReasons: [{ code: 'EMPTY_ROSTER', message: 'Aucun élève inscrit dans la classe.' }],
    };
  }

  // Per-type occurrence completeness (roadmap §11.6 first bullet).
  const types = assessmentTypes.map((type) => {
    const currentCount = instances.filter(
      (instance) => instance.assessmentTypeDefinitionId === type.definitionId
    ).length;

    let ok = true;

    if (type.occurrenceMode === 'SINGLE') {
      if (type.required && currentCount === 0) {
        ok = false;
        blockingReasons.push({
          code: 'REQUIRED_SINGLE_MISSING',
          message: `La ${type.shortName} (obligatoire) n'a pas encore été saisie.`,
        });
      }
    } else if (currentCount < type.minOccurrences) {
      ok = false;
      blockingReasons.push({
        code: 'REPEATABLE_BELOW_MINIMUM',
        message: `${String(currentCount)} ${pluralized(type.shortName, currentCount)} sur un minimum de ${String(type.minOccurrences)}.`,
      });
    }

    return toTypeCompleteness(type, currentCount, ok);
  });

  // Per-student cell completeness: every instance needs a coherent row.
  const resultsByStudent = new Map<string, Map<string, CompletenessStudentResult>>();

  for (const student of students) {
    resultsByStudent.set(student.id, new Map(student.results.map((r) => [r.instanceId, r])));
  }

  let completeStudents = 0;

  for (const student of students) {
    const rows = resultsByStudent.get(student.id) ?? new Map<string, CompletenessStudentResult>();
    const missing: string[] = [];

    for (const instance of instances) {
      // Closed instances are finalized by the teacher and do not require
      // per-student results — the teacher decided the assessment is done.
      if (instance.status === 'CLOSED') {
        continue;
      }

      const row = rows.get(instance.id);

      if (!row) {
        missing.push(instance.id);
        continue;
      }

      // Coherence: GRADED carries a value; every other state carries none.
      const coherent =
        row.state === 'GRADED' ? row.resultHundredths !== null : row.resultHundredths === null;

      if (!coherent) {
        missing.push(instance.id);
      }
    }

    if (missing.length > 0) {
      missingCellsByStudent[student.id] = missing;
    } else {
      completeStudents += 1;
    }
  }

  if (completeStudents < students.length) {
    const missingCount = students.length - completeStudents;
    blockingReasons.push({
      code: 'STUDENT_CELLS_MISSING',
      message: `${String(completeStudents)} élève${completeStudents > 1 ? 's' : ''} sur ${String(students.length)} complet${completeStudents > 1 ? 's' : ''} (${String(missingCount)} à compléter).`,
    });
  }

  return {
    complete: blockingReasons.length === 0,
    types,
    missingCellsByStudent,
    completeStudents,
    totalStudents: students.length,
    blockingReasons,
  };
}

function toTypeCompleteness(
  type: CompletenessAssessmentType,
  currentCount: number,
  ok = true
): TypeCompleteness {
  return {
    definitionId: type.definitionId,
    name: type.name,
    shortName: type.shortName,
    occurrenceMode: type.occurrenceMode,
    currentCount,
    minOccurrences: type.minOccurrences,
    maxOccurrences: type.maxOccurrences,
    required: type.required,
    ok,
  };
}
