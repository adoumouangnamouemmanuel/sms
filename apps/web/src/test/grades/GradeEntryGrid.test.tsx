import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AssessmentInstanceView,
  GradeContextResponse,
  SubmissionView,
} from '@edutrack/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { GradeEntryGrid, type GradeEntryClient } from '../../modules/grades/GradeEntryGrid';

const submission: SubmissionView = {
  id: '00000000-0000-4000-8000-00000000c001',
  schoolId: '00000000-0000-4000-8000-000000000101',
  termId: '00000000-0000-4000-8000-00000000b011',
  classSubjectId: '00000000-0000-4000-8000-00000000b601',
  teacherId: null,
  status: 'DRAFT',
  submittedAt: null,
  submittedBy: null,
  validatedAt: null,
  validatedBy: null,
  returnedAt: null,
  returnedBy: null,
  returnReason: null,
  reopenedAt: null,
  reopenedBy: null,
  reopenReason: null,
  createdAt: '2026-08-15T10:00:00.000Z',
  updatedAt: '2026-08-15T10:00:00.000Z',
  recordVersion: 1,
};

const devoir1: AssessmentInstanceView = {
  id: '00000000-0000-4000-8000-00000000d001',
  schoolId: '00000000-0000-4000-8000-000000000101',
  classSubjectId: '00000000-0000-4000-8000-00000000b601',
  termId: '00000000-0000-4000-8000-00000000b011',
  assessmentTypeDefinitionId: '00000000-0000-4000-8000-00000000e001',
  gradingPolicyId: '00000000-0000-4000-8000-00000000f001',
  instanceNumber: 1,
  label: 'Devoir 1',
  status: 'OPEN',
  createdBy: null,
  closedBy: null,
  closedAt: null,
  closeReason: null,
  createdAt: '2026-08-15T10:00:00.000Z',
  updatedAt: '2026-08-15T10:00:00.000Z',
  recordVersion: 1,
};

const devoir2: AssessmentInstanceView = {
  ...devoir1,
  id: '00000000-0000-4000-8000-00000000d002',
  instanceNumber: 2,
  label: 'Devoir 2',
};

const composition: AssessmentInstanceView = {
  ...devoir1,
  id: '00000000-0000-4000-8000-00000000d003',
  assessmentTypeDefinitionId: '00000000-0000-4000-8000-00000000e002',
  label: 'Composition',
};

function createContext(overrides: Partial<GradeContextResponse> = {}): GradeContextResponse {
  return {
    classroom: { id: '00000000-0000-4000-8000-00000000b401', code: '6E-A', name: '6e A' },
    subject: { id: '00000000-0000-4000-8000-00000000b501', code: 'MATH', name: 'Mathématiques' },
    classSubjectId: '00000000-0000-4000-8000-00000000b601',
    coefficient: 4,
    isRequired: true,
    policy: {
      id: '00000000-0000-4000-8000-00000000f001',
      name: 'Devoirs + Composition',
      version: 1,
      scaleMax: 20,
      passThreshold: 1000,
      decimalPrecision: 2,
      roundingMode: 'HALF_UP',
      matchedScope: 'SCHOOL_DEFAULT',
      derivedResults: [
        {
          id: '00000000-0000-4000-8000-00000000e010',
          name: 'Moyenne des devoirs',
          shortName: 'Moy. Dev.',
          operation: 'MEAN',
          sourceDefinitionIds: ['00000000-0000-4000-8000-00000000e001'],
          precision: 2,
          roundingMode: 'HALF_UP',
        },
      ],
      subjectResult: {
        name: 'Moyenne matière',
        shortName: 'Moy. Mat.',
        precision: 2,
        roundingMode: 'HALF_UP',
        inputs: [
          { sourceDefinitionId: '00000000-0000-4000-8000-00000000e010', weight: 5000 },
          { sourceDefinitionId: '00000000-0000-4000-8000-00000000e002', weight: 5000 },
        ],
      },
    },
    assessmentTypes: [
      {
        definitionId: '00000000-0000-4000-8000-00000000e001',
        name: 'Devoir',
        shortName: 'Devoir',
        scaleMax: 20,
        occurrenceMode: 'REPEATABLE',
        minOccurrences: 2,
        maxOccurrences: 6,
        required: true,
        teacherCanCreateInstances: true,
        instances: [devoir1, devoir2],
      },
      {
        definitionId: '00000000-0000-4000-8000-00000000e002',
        name: 'Composition',
        shortName: 'Composition',
        scaleMax: 20,
        occurrenceMode: 'SINGLE',
        minOccurrences: 1,
        maxOccurrences: 1,
        required: true,
        teacherCanCreateInstances: false,
        instances: [composition],
      },
    ],
    roster: [
      {
        studentId: '00000000-0000-4000-8000-00000000a001',
        studentCode: 'S001',
        studentName: 'Ali Ahmat',
      },
      {
        studentId: '00000000-0000-4000-8000-00000000a002',
        studentCode: 'S002',
        studentName: 'Aminata Mahamat',
      },
    ],
    configured: true,
    submission,
    ...overrides,
  };
}

function createClient(overrides: Partial<GradeEntryClient> = {}): GradeEntryClient {
  return {
    saveResults: vi.fn().mockResolvedValue([]),
    createInstance: vi.fn().mockResolvedValue(devoir1),
    closeInstance: vi.fn().mockResolvedValue(devoir1),
    submit: vi.fn().mockResolvedValue({ ...submission, status: 'SUBMITTED' }),
    ...overrides,
  };
}

afterEach(() => {
  window.localStorage.clear();
});

describe('GradeEntryGrid (roadmap §11.4)', () => {
  it('renders one column per actual instance plus the read-only derived previews', () => {
    render(
      <GradeEntryGrid
        client={createClient()}
        context={createContext()}
        resultsByInstance={{}}
        storageKey="test-grid-1"
      />
    );

    expect(screen.getByText('Devoir 1')).toBeInTheDocument();
    expect(screen.getByText('Devoir 2')).toBeInTheDocument();
    expect(screen.getByText('Composition')).toBeInTheDocument();
    expect(screen.getByText('Moy. Dev.')).toBeInTheDocument();
    expect(screen.getByText('Résultat matière')).toBeInTheDocument();
    expect(screen.getByText('Ali Ahmat')).toBeInTheDocument();
    expect(screen.getByText('Aminata Mahamat')).toBeInTheDocument();
  });

  it('previews the derived mean and subject result from typed marks (same engine as the backend)', async () => {
    const userSession = userEvent.setup();
    const context = createContext();
    render(
      <GradeEntryGrid
        client={createClient()}
        context={context}
        resultsByInstance={{}}
        storageKey="test-grid-2"
      />
    );

    const firstInput = screen.getByLabelText('Devoir 1 - Ali Ahmat');
    const secondInput = screen.getByLabelText('Devoir 2 - Ali Ahmat');

    await userSession.type(firstInput, '10');
    await userSession.type(secondInput, '14');

    // Moy. Dev. = (10 + 14) / 2 = 12; subject result missing (no composition).
    expect(await screen.findByText('12')).toBeInTheDocument();
  });

  it('normalizes a decimal comma and autosaves hundredths after the debounce', async () => {
    const userSession = userEvent.setup();
    const saveResults = vi.fn().mockResolvedValue([]);
    render(
      <GradeEntryGrid
        client={createClient({ saveResults })}
        context={createContext()}
        resultsByInstance={{}}
        storageKey="test-grid-3"
      />
    );

    const firstInput = screen.getByLabelText('Devoir 1 - Ali Ahmat');
    await userSession.type(firstInput, '12,5');

    await vi.waitFor(
      () => {
        expect(saveResults).toHaveBeenCalledWith(
          '00000000-0000-4000-8000-00000000d001',
          expect.arrayContaining([
            expect.objectContaining({
              studentId: '00000000-0000-4000-8000-00000000a001',
              state: 'GRADED',
              resultHundredths: 1250,
            }),
          ])
        );
      },
      { timeout: 2000 }
    );

    // Untouched students must not be pushed as MISSING rows.
    expect(saveResults).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-00000000d001',
      expect.not.arrayContaining([
        expect.objectContaining({ studentId: '00000000-0000-4000-8000-00000000a002' }),
      ])
    );
  });

  it('enables submission only when every cell is complete', async () => {
    const userSession = userEvent.setup();
    const submit = vi.fn().mockResolvedValue({ ...submission, status: 'SUBMITTED' });
    render(
      <GradeEntryGrid
        client={createClient({ submit })}
        context={createContext()}
        resultsByInstance={{}}
        storageKey="test-grid-4"
      />
    );

    const submitButton = screen.getByRole('button', { name: 'Soumettre pour validation' });
    expect(submitButton).toBeDisabled();

    // Fill every cell for both students: 2 devoirs + 1 composition.
    const students = ['Ali Ahmat', 'Aminata Mahamat'];
    for (const student of students) {
      await userSession.type(screen.getByLabelText(`Devoir 1 - ${student}`), '10');
      await userSession.type(screen.getByLabelText(`Devoir 2 - ${student}`), '12');
      await userSession.type(screen.getByLabelText(`Composition - ${student}`), '14');
    }

    await vi.waitFor(() => {
      expect(submitButton).toBeEnabled();
    });
    await userSession.click(submitButton);
    expect(submit).toHaveBeenCalledWith(submission.id);
  });

  it('restores in-progress drafts from local storage (restart recovery)', () => {
    window.localStorage.setItem(
      'test-grid-5',
      JSON.stringify({
        '00000000-0000-4000-8000-00000000a001': {
          '00000000-0000-4000-8000-00000000d001': { raw: '13,5', state: 'GRADED' },
        },
      })
    );

    render(
      <GradeEntryGrid
        client={createClient()}
        context={createContext()}
        resultsByInstance={{}}
        storageKey="test-grid-5"
      />
    );

    expect(screen.getByLabelText('Devoir 1 - Ali Ahmat')).toHaveValue('13,5');
  });

  it('locks editing once the submission is SUBMITTED', () => {
    render(
      <GradeEntryGrid
        client={createClient()}
        context={createContext({
          submission: { ...submission, status: 'SUBMITTED' },
        })}
        resultsByInstance={{}}
        storageKey="test-grid-6"
      />
    );

    expect(screen.getByLabelText('Devoir 1 - Ali Ahmat')).toBeDisabled();
    expect(screen.getByText('Soumis')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Soumettre pour validation' })
    ).not.toBeInTheDocument();
  });
});
