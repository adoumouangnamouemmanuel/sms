import { describe, expect, it } from 'vitest';
import { evaluateCompleteness, type CompletenessAssessmentType } from '../completeness.js';

const devoir: CompletenessAssessmentType = {
  definitionId: 'devoir',
  name: 'Devoir',
  shortName: 'Devoir',
  occurrenceMode: 'REPEATABLE',
  minOccurrences: 2,
  maxOccurrences: 6,
  required: true,
};

const composition: CompletenessAssessmentType = {
  definitionId: 'composition',
  name: 'Composition',
  shortName: 'Composition',
  occurrenceMode: 'SINGLE',
  minOccurrences: 1,
  maxOccurrences: 1,
  required: true,
};

const optionalEval: CompletenessAssessmentType = {
  definitionId: 'eval',
  name: 'Évaluation',
  shortName: 'Évaluation',
  occurrenceMode: 'REPEATABLE',
  minOccurrences: 0,
  maxOccurrences: 3,
  required: false,
};

const studentA = {
  id: 'student-a',
  results: [] as { instanceId: string; state: 'GRADED'; resultHundredths: number }[],
};

describe('evaluateCompleteness', () => {
  it('reports an empty roster as blocking with a specific reason', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [devoir],
      instances: [],
      students: [],
    });

    expect(verdict.complete).toBe(false);
    expect(verdict.blockingReasons).toEqual([
      { code: 'EMPTY_ROSTER', message: 'Aucun élève inscrit dans la classe.' },
    ]);
  });

  it('blocks a required single with zero instances', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [composition],
      instances: [],
      students: [studentA],
    });

    expect(verdict.complete).toBe(false);
    expect(verdict.blockingReasons[0]).toMatchObject({
      code: 'REQUIRED_SINGLE_MISSING',
    });
    expect(
      verdict.blockingReasons.some((reason) => reason.message.includes('Composition'))
    ).toBe(true);
  });

  it('blocks a repeatable type below its minimum with a counted message', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [devoir],
      instances: [{ id: 'd1', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' }],
      students: [studentA],
    });

    expect(verdict.complete).toBe(false);
    expect(verdict.blockingReasons[0]).toEqual({
      code: 'REPEATABLE_BELOW_MINIMUM',
      message: '1 Devoir sur un minimum de 2.',
    });
    expect(verdict.types[0]).toMatchObject({ currentCount: 1, minOccurrences: 2, ok: false });
  });

  it('passes the type check when the repeatable minimum is met', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [devoir],
      instances: [
        { id: 'd1', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
        { id: 'd2', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
      ],
      students: [studentA],
    });

    expect(verdict.types[0]).toMatchObject({ currentCount: 2, ok: true });
  });

  it('does not require optional repeatable types', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [optionalEval],
      instances: [],
      students: [studentA],
    });

    expect(verdict.types[0]?.ok).toBe(true);
  });

  it('counts students with a missing or incoherent cell for an instance', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [devoir],
      instances: [
        { id: 'd1', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
        { id: 'd2', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
      ],
      students: [
        {
          id: 'student-a',
          results: [
            { instanceId: 'd1', state: 'GRADED', resultHundredths: 1200 },
            { instanceId: 'd2', state: 'GRADED', resultHundredths: 800 },
          ],
        },
        {
          id: 'student-b',
          results: [{ instanceId: 'd1', state: 'GRADED', resultHundredths: 900 }],
        },
        {
          id: 'student-c',
          results: [
            { instanceId: 'd1', state: 'GRADED', resultHundredths: 900 },
            // Incoherent: non-graded state carrying a value.
            { instanceId: 'd2', state: 'MISSING', resultHundredths: 0 },
          ],
        },
      ],
    });

    expect(verdict.complete).toBe(false);
    expect(verdict.completeStudents).toBe(1);
    expect(verdict.totalStudents).toBe(3);
    expect(verdict.missingCellsByStudent['student-b']).toEqual(['d2']);
    expect(verdict.missingCellsByStudent['student-c']).toEqual(['d2']);
    expect(verdict.blockingReasons).toContainEqual({
      code: 'STUDENT_CELLS_MISSING',
      message: '1 élève sur 3 complet (2 à compléter).',
    });
  });

  it('is complete when every cell has a coherent state (non-graded states allowed)', () => {
    const verdict = evaluateCompleteness({
      assessmentTypes: [devoir, composition],
      instances: [
        { id: 'd1', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
        { id: 'd2', assessmentTypeDefinitionId: 'devoir', status: 'OPEN' },
        { id: 'c1', assessmentTypeDefinitionId: 'composition', status: 'OPEN' },
      ],
      students: [
        {
          id: 'student-a',
          results: [
            { instanceId: 'd1', state: 'GRADED', resultHundredths: 1200 },
            { instanceId: 'd2', state: 'GRADED', resultHundredths: 0 },
            { instanceId: 'c1', state: 'ABSENT', resultHundredths: null },
          ],
        },
        {
          id: 'student-b',
          results: [
            { instanceId: 'd1', state: 'GRADED', resultHundredths: 900 },
            { instanceId: 'd2', state: 'GRADED', resultHundredths: 1400 },
            { instanceId: 'c1', state: 'NOT_APPLICABLE', resultHundredths: null },
          ],
        },
      ],
    });

    expect(verdict.complete).toBe(true);
    expect(verdict.completeStudents).toBe(2);
    expect(verdict.blockingReasons).toEqual([]);
  });
});
