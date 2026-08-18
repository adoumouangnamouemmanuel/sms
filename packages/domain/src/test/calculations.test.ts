import { describe, expect, it } from 'vitest';
import {
  derivedValue,
  isPassing,
  outOfRangeMarks,
  overallAverage,
  resolveSourceValue,
  subjectResult,
  type CalculationDerivedResult,
  type CalculationPolicy,
} from '../calculations.js';

/** /20 policy: Devoir (repeatable, mean) + Composition (single) → subject result. */
function createPolicy(): CalculationPolicy {
  return {
    scaleMax: 20,
    passThreshold: 1000,
    assessmentTypes: [
      { definitionId: 'devoir', scaleMax: 20 },
      { definitionId: 'composition', scaleMax: 20 },
    ],
    derivedResults: [
      {
        id: 'eval',
        operation: 'MEAN',
        sourceDefinitionIds: ['devoir'],
        precision: 2,
        roundingMode: 'HALF_UP',
      },
    ],
    subjectResult: {
      precision: 2,
      roundingMode: 'HALF_UP',
      inputs: [
        { sourceDefinitionId: 'eval', weight: 6000 },
        { sourceDefinitionId: 'composition', weight: 4000 },
      ],
    },
  };
}

const evalDefinition: CalculationDerivedResult = {
  id: 'eval',
  operation: 'MEAN',
  sourceDefinitionIds: ['devoir'],
  precision: 2,
  roundingMode: 'HALF_UP',
};

describe('derivedValue (MEAN)', () => {
  it('averages graded marks with half-up rounding at the derived precision', () => {
    const marks = new Map([['devoir', [1000, 1450, 1800]]]);
    expect(derivedValue(evalDefinition, marks)).toEqual({ ok: true, valueHundredths: 1417 });
  });

  it('rounds .5 boundaries up (HALF_UP)', () => {
    const marks = new Map([['devoir', [1000, 1001]]]);
    expect(derivedValue(evalDefinition, marks)).toEqual({ ok: true, valueHundredths: 1001 });
  });

  it('truncates instead of rounding when configured', () => {
    const truncating: CalculationDerivedResult = {
      id: 'eval',
      operation: 'MEAN',
      sourceDefinitionIds: ['devoir'],
      precision: 2,
      roundingMode: 'TRUNCATE',
    };
    const marks = new Map([['devoir', [1000, 1001]]]);
    expect(derivedValue(truncating, marks)).toEqual({ ok: true, valueHundredths: 1000 });
  });

  it('treats explicit zeros as valid marks and includes them in the mean', () => {
    const marks = new Map([['devoir', [0, 2000]]]);
    expect(derivedValue(evalDefinition, marks)).toEqual({ ok: true, valueHundredths: 1000 });
  });

  it('fails loudly when a source type has no graded mark (missing never means 0)', () => {
    const marks = new Map([['devoir', []]]);
    expect(derivedValue(evalDefinition, marks)).toEqual({
      ok: false,
      reason: 'MISSING_SOURCE',
      sourceDefinitionIds: ['devoir'],
    });
  });
});

describe('subjectResult (weighted)', () => {
  it('computes the weighted combination of derived + single inputs', () => {
    const policy = createPolicy();
    const marks = new Map([
      ['devoir', [1000, 1400]],
      ['composition', [1600]],
    ]);
    // eval = 1200; subject = (0.6 × 1200 + 0.4 × 1600) = 1360
    expect(subjectResult(policy, marks)).toEqual({ ok: true, valueHundredths: 1360 });
  });

  it('rounds the subject result at its own boundary (HALF_UP)', () => {
    const policy = createPolicy();
    const marks = new Map([
      ['devoir', [1000, 1000, 1000, 1001]],
      ['composition', [1000]],
    ]);
    // eval = 1000 (rounded); subject = 0.6×1000 + 0.4×1000 = 1000
    expect(subjectResult(policy, marks)).toEqual({ ok: true, valueHundredths: 1000 });
  });

  it('fails with the missing source ids when any input is unrecorded', () => {
    const policy = createPolicy();
    const marks = new Map([['devoir', [1000, 1400]]]);
    expect(subjectResult(policy, marks)).toEqual({
      ok: false,
      reason: 'MISSING_SOURCE',
      sourceDefinitionIds: ['composition'],
    });
  });

  it('throws on a zero total weight (policy bug) instead of NaN', () => {
    const policy = createPolicy();
    policy.subjectResult.inputs = policy.subjectResult.inputs.map((input) => ({
      ...input,
      weight: 0,
    }));
    const marks = new Map([
      ['devoir', [1000]],
      ['composition', [1000]],
    ]);
    expect(() => subjectResult(policy, marks)).toThrow(/positive total weight/);
  });
});

describe('resolveSourceValue', () => {
  it('resolves a single assessment type to the mean of its marks', () => {
    const policy = createPolicy();
    const marks = new Map([['composition', [1500, 1700]]]);
    expect(resolveSourceValue(policy, 'composition', marks)).toEqual({
      ok: true,
      valueHundredths: 1600,
    });
  });

  it('resolves a derived result through the derived engine', () => {
    const policy = createPolicy();
    const marks = new Map([['devoir', [1000, 2000]]]);
    expect(resolveSourceValue(policy, 'eval', marks)).toEqual({
      ok: true,
      valueHundredths: 1500,
    });
  });

  it('reports an unknown source id as missing', () => {
    const policy = createPolicy();
    expect(resolveSourceValue(policy, 'unknown', new Map())).toEqual({
      ok: false,
      reason: 'MISSING_SOURCE',
      sourceDefinitionIds: ['unknown'],
    });
  });
});

describe('overallAverage', () => {
  it('computes sum(coefficient × result) / sum(coefficient) with final rounding', () => {
    // Math 4 × 12.50 + Français 3 × 10.00 = 80.00 / 7 = 11.43 (half-up)
    const outcome = overallAverage(
      [
        { coefficient: 4, subjectResultHundredths: 1250 },
        { coefficient: 3, subjectResultHundredths: 1000 },
      ],
      2,
      'HALF_UP'
    );
    expect(outcome).toEqual({ ok: true, valueHundredths: 1143 });
  });

  it('returns ZERO_COEFFICIENT_TOTAL instead of NaN for an all-zero coefficient set', () => {
    expect(
      overallAverage([{ coefficient: 0, subjectResultHundredths: 1250 }], 2, 'HALF_UP')
    ).toEqual({ ok: false, reason: 'ZERO_COEFFICIENT_TOTAL' });
    expect(overallAverage([], 2, 'HALF_UP')).toEqual({
      ok: false,
      reason: 'ZERO_COEFFICIENT_TOTAL',
    });
  });

  it('truncates at the final boundary when configured', () => {
    // (1001 + 1000) / 2 = 1000.5 → 1000 when truncating, 1001 half-up.
    expect(
      overallAverage(
        [
          { coefficient: 1, subjectResultHundredths: 1001 },
          { coefficient: 1, subjectResultHundredths: 1000 },
        ],
        2,
        'TRUNCATE'
      )
    ).toEqual({ ok: true, valueHundredths: 1000 });
    expect(
      overallAverage(
        [
          { coefficient: 1, subjectResultHundredths: 1001 },
          { coefficient: 1, subjectResultHundredths: 1000 },
        ],
        2,
        'HALF_UP'
      )
    ).toEqual({ ok: true, valueHundredths: 1001 });
  });
});

describe('isPassing / range validation', () => {
  it('passes exactly at the threshold and fails one hundredth below', () => {
    expect(isPassing(1000, 1000)).toBe(true);
    expect(isPassing(999, 1000)).toBe(false);
  });

  it('flags marks outside [0, scaleMax] in hundredths', () => {
    const policy = createPolicy();
    const marks = new Map([
      ['devoir', [0, 2000]],
      ['composition', [2001, -5]],
    ]);
    const issues = outOfRangeMarks(policy.assessmentTypes, marks);
    expect(issues).toEqual([
      { definitionId: 'composition', markHundredths: 2001, scaleMaxHundredths: 2000 },
      { definitionId: 'composition', markHundredths: -5, scaleMaxHundredths: 2000 },
    ]);
  });

  it('accepts zero and the exact scale maximum', () => {
    const policy = createPolicy();
    const marks = new Map([['devoir', [0, 2000]]]);
    expect(outOfRangeMarks(policy.assessmentTypes, marks)).toEqual([]);
  });
});
