import {
  type CalculationPolicy,
  derivedValue,
  evaluateCompleteness,
  formatGradeHundredths,
  parseGradeInput,
  subjectResult,
} from '@edutrack/domain';
import type {
  AssessmentInstanceView,
  GradeContextResponse,
  StudentAssessmentResultView,
  StudentResultState,
} from '@edutrack/shared';

/**
 * Phase 5.4 grade-entry grid model helpers (roadmap §11.4).
 *
 * Pure functions that turn the grade context + loaded results into the grid's
 * cell model, the read-only derived/subject previews (computed with the same
 * domain engine as the backend, §11.5) and the live completeness verdict
 * (§11.6). Kept outside the component so the grid stays a thin, testable UI.
 */

export interface CellDraft {
  raw: string;
  state: StudentResultState;
  /**
   * True once the teacher has explicitly acted on the cell (typed a mark or
   * picked a state). Pristine cells stay untouched so the completeness gate
   * does not treat the default MISSING as a recorded decision, and the
   * autosave does not push MISSING rows for students nobody touched.
   */
  touched: boolean;
}

export interface InstanceColumn {
  id: string;
  instanceNumber: number;
  label: string;
  status: AssessmentInstanceView['status'];
  assessmentTypeDefinitionId: string;
  scaleMax: number;
}

export type DraftsByCell = Record<string, Record<string, CellDraft>>;

export const GRADE_STATES: StudentResultState[] = [
  'GRADED',
  'MISSING',
  'ABSENT',
  'EXCUSED',
  'NOT_APPLICABLE',
];

/** The grid's instance columns: one per ACTUAL instance, never the max. */
export function instanceColumnsOf(context: GradeContextResponse): InstanceColumn[] {
  return context.assessmentTypes.flatMap((type) =>
    type.instances.map((instance) => ({
      id: instance.id,
      instanceNumber: instance.instanceNumber,
      label: instance.label,
      status: instance.status,
      assessmentTypeDefinitionId: type.definitionId,
      scaleMax: type.scaleMax,
    }))
  );
}

export function emptyCell(): CellDraft {
  return { raw: '', state: 'MISSING', touched: false };
}

/**
 * Initial cell drafts from the persisted results: GRADED cells render their
 * value (comma formatting), non-graded cells keep their state with an empty
 * input. Zero is a valid grade and renders as "0".
 */
export function buildInitialDrafts(
  context: GradeContextResponse,
  resultsByInstance: Record<string, StudentAssessmentResultView[]>
): DraftsByCell {
  const drafts: DraftsByCell = {};

  for (const student of context.roster) {
    const cells: Record<string, CellDraft> = {};

    for (const column of instanceColumnsOf(context)) {
      const result = (resultsByInstance[column.id] ?? []).find(
        (row) => row.studentId === student.studentId
      );

      if (!result) {
        cells[column.id] = emptyCell();
      } else if (result.state === 'GRADED' && result.resultHundredths !== null) {
        cells[column.id] = {
          raw: formatGradeHundredths(result.resultHundredths, column.scaleMax),
          state: 'GRADED',
          touched: true,
        };
      } else {
        cells[column.id] = { raw: '', state: result.state, touched: true };
      }
    }

    drafts[student.studentId] = cells;
  }

  return drafts;
}

/** Merge persisted drafts over freshly loaded ones (restart recovery). */
export function mergeRecoveredDrafts(
  base: DraftsByCell,
  recovered: DraftsByCell | null
): DraftsByCell {
  if (!recovered) {
    return base;
  }

  const merged: DraftsByCell = {};

  for (const student of Object.keys(base)) {
    const baseCells = base[student] ?? {};
    const recoveredCells = recovered[student] ?? {};
    const cells: Record<string, CellDraft> = {};

    for (const instanceId of Object.keys(baseCells)) {
      const recoveredCell = recoveredCells[instanceId];
      // Drafts recovered from local storage were entered by the teacher before
      // a restart, so they always count as touched decisions.
      cells[instanceId] = recoveredCell
        ? { ...recoveredCell, touched: true }
        : { ...(baseCells[instanceId] ?? emptyCell()) };
    }

    merged[student] = cells;
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Previews: the SAME pure engine as the backend (roadmap §11.5)
// ---------------------------------------------------------------------------

export function toCalculationPolicy(context: GradeContextResponse): CalculationPolicy {
  return {
    scaleMax: context.policy.scaleMax,
    passThreshold: context.policy.passThreshold,
    assessmentTypes: context.assessmentTypes.map((type) => ({
      definitionId: type.definitionId,
      scaleMax: type.scaleMax,
    })),
    derivedResults: context.policy.derivedResults.map((derived) => ({
      id: derived.id,
      operation: derived.operation,
      sourceDefinitionIds: derived.sourceDefinitionIds,
      precision: derived.precision,
      roundingMode: derived.roundingMode,
    })),
    subjectResult: {
      precision: context.policy.subjectResult.precision,
      roundingMode: context.policy.subjectResult.roundingMode,
      inputs: context.policy.subjectResult.inputs.map((input) => ({
        sourceDefinitionId: input.sourceDefinitionId,
        weight: input.weight,
      })),
    },
  };
}

/**
 * Marks per assessment-type definition per student, from the LIVE drafts:
 * every GRADED cell with a parseable value counts (zero included); non-graded
 * cells contribute nothing. Invalid raw text is treated as "not a mark".
 */
export function buildMarksByStudent(
  context: GradeContextResponse,
  drafts: DraftsByCell
): Map<string, Map<string, number[]>> {
  const result = new Map<string, Map<string, number[]>>();

  for (const student of context.roster) {
    const byDefinition = new Map<string, number[]>();
    const cells = drafts[student.studentId] ?? {};

    for (const column of instanceColumnsOf(context)) {
      const cell = cells[column.id];

      if (cell?.state !== 'GRADED') {
        continue;
      }

      const parsed = parseGradeInput(cell.raw);

      if (!parsed.ok) {
        continue;
      }

      const marks = byDefinition.get(column.assessmentTypeDefinitionId) ?? [];
      marks.push(parsed.hundredths);
      byDefinition.set(column.assessmentTypeDefinitionId, marks);
    }

    result.set(student.studentId, byDefinition);
  }

  return result;
}

export interface DerivedPreview {
  definitionId: string;
  label: string;
  value: string | null;
  missing: boolean;
}

export interface SubjectPreview {
  label: string;
  value: string | null;
  missing: boolean;
  passing: boolean | null;
}

/** Read-only derived columns (MEAN of the graded source instances). */
export function computeDerivedPreviews(
  context: GradeContextResponse,
  drafts: DraftsByCell
): Record<string, DerivedPreview[]> {
  const marksByStudent = buildMarksByStudent(context, drafts);
  const previews: Record<string, DerivedPreview[]> = {};

  for (const student of context.roster) {
    previews[student.studentId] = context.policy.derivedResults.map((derived) => {
      const outcome = derivedValue(derived, marksByStudent.get(student.studentId) ?? new Map());

      if (!outcome.ok) {
        return { definitionId: derived.id, label: derived.shortName, value: null, missing: true };
      }

      return {
        definitionId: derived.id,
        label: derived.shortName,
        value: formatGradeHundredths(outcome.valueHundredths, context.policy.scaleMax),
        missing: false,
      };
    });
  }

  return previews;
}

/** Read-only subject-result column: weighted result + pass/fail hint. */
export function computeSubjectPreviews(
  context: GradeContextResponse,
  drafts: DraftsByCell
): Record<string, SubjectPreview> {
  const policy = toCalculationPolicy(context);
  const marksByStudent = buildMarksByStudent(context, drafts);
  const previews: Record<string, SubjectPreview> = {};

  for (const student of context.roster) {
    const outcome = subjectResult(policy, marksByStudent.get(student.studentId) ?? new Map());

    if (!outcome.ok) {
      previews[student.studentId] = {
        label: context.policy.subjectResult.shortName,
        value: null,
        missing: true,
        passing: null,
      };
      continue;
    }

    previews[student.studentId] = {
      label: context.policy.subjectResult.shortName,
      value: formatGradeHundredths(outcome.valueHundredths, context.policy.scaleMax),
      missing: false,
      passing: outcome.valueHundredths >= context.policy.passThreshold,
    };
  }

  return previews;
}

/** Live completeness of the CURRENT drafts (submit gate, §11.6). */
export function computeGridCompleteness(context: GradeContextResponse, drafts: DraftsByCell) {
  const columns = instanceColumnsOf(context);

  return evaluateCompleteness({
    assessmentTypes: context.assessmentTypes.map((type) => ({
      definitionId: type.definitionId,
      name: type.name,
      shortName: type.shortName,
      occurrenceMode: type.occurrenceMode,
      minOccurrences: type.minOccurrences,
      maxOccurrences: type.maxOccurrences,
      required: type.required,
    })),
    instances: columns.map((column) => ({
      id: column.id,
      assessmentTypeDefinitionId: column.assessmentTypeDefinitionId,
      status: column.status,
    })),
    students: context.roster.map((student) => ({
      id: student.studentId,
      results: columns.flatMap((column) => {
        const cell = drafts[student.studentId]?.[column.id];

        // A pristine (untouched) cell is not a recorded decision: it stays
        // absent from the completeness input, so the engine reports it as
        // missing and blocks submission until the teacher acts on it.
        if (!cell?.touched) {
          return [];
        }

        const parsed = cell.state === 'GRADED' ? parseGradeInput(cell.raw) : { ok: false as const };

        return [
          {
            instanceId: column.id,
            state: cell.state,
            resultHundredths: cell.state === 'GRADED' && parsed.ok ? parsed.hundredths : null,
          },
        ];
      }),
    })),
  });
}
