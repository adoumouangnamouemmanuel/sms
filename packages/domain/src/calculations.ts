import type { RoundingMode } from '@edutrack/shared';
import { roundToPrecision } from './grading-policy.js';

/**
 * Phase 5.5 - shared calculation engine (roadmap §11.5).
 *
 * Deterministic, integer-hundredths arithmetic for the neutral model:
 *  - derived values (V1 operation MEAN) from graded marks,
 *  - the official weighted subject result from its inputs,
 *  - the overall average across subject results (weighted values / applicable
 *    coefficients), rounded once at the final boundary,
 *  - pass/fail against the policy's configured threshold,
 *  - range validation against the policy's scale maximum.
 *
 * These pure functions are the ONE source of computation: the UI preview, the
 * API and (in Phase 6) the official bulletins must all call the same engine.
 * Marks are integer hundredths; zero is a valid grade and is never conflated
 * with a missing mark (AGENTS.md §9.1). When an input source has no graded
 * mark the engine returns an explicit MISSING_SOURCE result instead of
 * inventing 0.
 */

// ---------------------------------------------------------------------------
// Input shapes (the policy document, projection)
// ---------------------------------------------------------------------------

export interface CalculationAssessmentType {
  definitionId: string;
  /** Raw scale maximum in units (20, 10, 100...) for range validation. */
  scaleMax: number;
}

export interface CalculationDerivedResult {
  id: string;
  /** V1 supports MEAN only (design §9.2). */
  operation: 'MEAN';
  /** Assessment-type definition ids this derived result averages. */
  sourceDefinitionIds: string[];
  precision: number;
  roundingMode: RoundingMode;
}

export interface CalculationSubjectResultInput {
  /** Source definition id: an assessment type or a derived result. */
  sourceDefinitionId: string;
  /** Weight in hundredths of a percent (5000 = 50%). */
  weight: number;
}

export interface CalculationSubjectResult {
  precision: number;
  roundingMode: RoundingMode;
  inputs: CalculationSubjectResultInput[];
}

export interface CalculationPolicy {
  /** Raw scale maximum in units (20, 10, ...). */
  scaleMax: number;
  /** Pass threshold in hundredths (1000 = 10.00 on a /20 scale). */
  passThreshold: number;
  assessmentTypes: CalculationAssessmentType[];
  derivedResults: CalculationDerivedResult[];
  subjectResult: CalculationSubjectResult;
}

/** Marks per assessment-type definition id (integer hundredths, GRADED rows only). */
export type MarksByDefinitionId = ReadonlyMap<string, readonly number[]>;

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type CalculationOutcome =
  | { ok: true; valueHundredths: number }
  | { ok: false; reason: 'MISSING_SOURCE'; sourceDefinitionIds: string[] };

export type OverallAverageOutcome =
  { ok: true; valueHundredths: number } | { ok: false; reason: 'ZERO_COEFFICIENT_TOTAL' };

// ---------------------------------------------------------------------------
// Range validation (roadmap §11.5)
// ---------------------------------------------------------------------------

/** Out-of-range marks (hundredths) for one definition, vs its raw scale max. */
export interface OutOfRangeMark {
  definitionId: string;
  markHundredths: number;
  scaleMaxHundredths: number;
}

/**
 * Every graded mark must sit within [0, scaleMax] in hundredths. Returns the
 * offending marks (empty = valid). The database CHECK is the hard backstop;
 * this is the deterministic domain check used by previews and the completeness
 * engine before any calculation.
 */
export function outOfRangeMarks(
  assessmentTypes: readonly CalculationAssessmentType[],
  marksByDefinitionId: MarksByDefinitionId
): OutOfRangeMark[] {
  const issues: OutOfRangeMark[] = [];

  for (const type of assessmentTypes) {
    const scaleMaxHundredths = type.scaleMax * 100;
    const marks = marksByDefinitionId.get(type.definitionId) ?? [];

    for (const mark of marks) {
      if (mark < 0 || mark > scaleMaxHundredths) {
        issues.push({
          definitionId: type.definitionId,
          markHundredths: mark,
          scaleMaxHundredths,
        });
      }
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Derived values (V1: MEAN of graded source instances)
// ---------------------------------------------------------------------------

/**
 * The derived value of one derived result: the MEAN of the graded marks of its
 * source assessment types, rounded at the derived result's own precision and
 * rounding mode. Zero marks count (zero is a valid grade); a source type with
 * no graded mark yields MISSING_SOURCE.
 */
export function derivedValue(
  definition: CalculationDerivedResult,
  marksByDefinitionId: MarksByDefinitionId
): CalculationOutcome {
  const missing: string[] = [];

  for (const sourceId of definition.sourceDefinitionIds) {
    const marks = marksByDefinitionId.get(sourceId);
    if (!marks || marks.length === 0) {
      missing.push(sourceId);
    }
  }

  if (missing.length > 0) {
    return { ok: false, reason: 'MISSING_SOURCE', sourceDefinitionIds: missing };
  }

  const allMarks: number[] = [];

  for (const sourceId of definition.sourceDefinitionIds) {
    allMarks.push(...(marksByDefinitionId.get(sourceId) ?? []));
  }

  return {
    ok: true,
    valueHundredths: roundToPrecision(
      allMarks.reduce((sum, mark) => sum + mark, 0),
      allMarks.length,
      definition.precision,
      definition.roundingMode
    ),
  };
}

// ---------------------------------------------------------------------------
// Official subject result (weighted combination of its inputs)
// ---------------------------------------------------------------------------

/**
 * Resolves one input source (assessment type or derived result) to its
 * hundredths value. An assessment type resolves to the MEAN of its graded
 * marks (a single mark for SINGLE types); a derived result resolves through
 * derivedValue. Missing graded marks on any input fail the whole subject
 * result with the offending source ids.
 */
export function resolveSourceValue(
  policy: CalculationPolicy,
  sourceDefinitionId: string,
  marksByDefinitionId: MarksByDefinitionId
): CalculationOutcome {
  const type = policy.assessmentTypes.find((t) => t.definitionId === sourceDefinitionId);
  const derived = policy.derivedResults.find((d) => d.id === sourceDefinitionId);

  if (type) {
    const marks = marksByDefinitionId.get(type.definitionId) ?? [];

    if (marks.length === 0) {
      return { ok: false, reason: 'MISSING_SOURCE', sourceDefinitionIds: [type.definitionId] };
    }

    return {
      ok: true,
      valueHundredths: roundToPrecision(
        marks.reduce((sum, mark) => sum + mark, 0),
        marks.length,
        // An assessment type used directly as a subject-result input keeps the
        // subject result's own precision/rounding for its mean (the type has
        // no precision of its own; scale is raw units).
        policy.subjectResult.precision,
        policy.subjectResult.roundingMode
      ),
    };
  }

  if (derived) {
    return derivedValue(derived, marksByDefinitionId);
  }

  return { ok: false, reason: 'MISSING_SOURCE', sourceDefinitionIds: [sourceDefinitionId] };
}

/**
 * The official subject result: the weighted combination of its inputs, where
 * `weighted value = result × coefficient` happens at the bulletin level
 * (overallAverage) and here the result is
 * `sum(weight × inputValue) / sum(weight)`, rounded at the subject result's
 * precision and rounding mode (design §9.3). A zero total weight is a policy
 * configuration bug and throws - never NaN (AGENTS.md §9.1).
 */
export function subjectResult(
  policy: CalculationPolicy,
  marksByDefinitionId: MarksByDefinitionId
): CalculationOutcome {
  const inputs = policy.subjectResult.inputs;

  if (inputs.length === 0) {
    throw new Error('subjectResult requires at least one input.');
  }

  let weightedSum = 0;
  let totalWeight = 0;
  const missing: string[] = [];

  for (const input of inputs) {
    const source = resolveSourceValue(policy, input.sourceDefinitionId, marksByDefinitionId);

    if (!source.ok) {
      missing.push(...source.sourceDefinitionIds);
      continue;
    }

    weightedSum += input.weight * source.valueHundredths;
    totalWeight += input.weight;
  }

  if (missing.length > 0) {
    return { ok: false, reason: 'MISSING_SOURCE', sourceDefinitionIds: missing };
  }

  if (totalWeight <= 0) {
    throw new Error('subjectResult requires a positive total weight.');
  }

  return {
    ok: true,
    valueHundredths: roundToPrecision(
      weightedSum,
      totalWeight,
      policy.subjectResult.precision,
      policy.subjectResult.roundingMode
    ),
  };
}

// ---------------------------------------------------------------------------
// Overall average (preview + Phase 6 official boundary)
// ---------------------------------------------------------------------------

export interface OverallAverageItem {
  /** Subject coefficient (raw units, >= 1). */
  coefficient: number;
  /** Official subject result in hundredths. */
  subjectResultHundredths: number;
}

/**
 * Overall average = sum(coefficient × result) / sum(coefficient), rounded
 * once at the final boundary with the policy's precision and rounding mode.
 * A zero total coefficient returns a controlled ZERO_COEFFICIENT_TOTAL
 * outcome - never NaN, infinity or a crash.
 */
export function overallAverage(
  items: readonly OverallAverageItem[],
  precision: number,
  roundingMode: RoundingMode
): OverallAverageOutcome {
  let weightedSum = 0;
  let totalCoefficient = 0;

  for (const item of items) {
    weightedSum += item.coefficient * item.subjectResultHundredths;
    totalCoefficient += item.coefficient;
  }

  if (totalCoefficient <= 0) {
    return { ok: false, reason: 'ZERO_COEFFICIENT_TOTAL' };
  }

  return {
    ok: true,
    valueHundredths: roundToPrecision(weightedSum, totalCoefficient, precision, roundingMode),
  };
}

// ---------------------------------------------------------------------------
// Pass / fail (policy threshold)
// ---------------------------------------------------------------------------

/** Exactly the threshold passes; one hundredth below fails (AGENTS.md §9.1). */
export function isPassing(valueHundredths: number, passThresholdHundredths: number): boolean {
  return valueHundredths >= passThresholdHundredths;
}
