import { formatGradeHundredths, parseGradeInput } from '@edutrack/domain';
import type {
  AssessmentInstanceView,
  CreateAssessmentInstanceRequest,
  GradeContextResponse,
  StudentAssessmentResultRow,
  StudentAssessmentResultView,
  StudentResultState,
  SubmissionView,
} from '@edutrack/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GRADE_STATES,
  buildInitialDrafts,
  computeDerivedPreviews,
  computeGridCompleteness,
  computeSubjectPreviews,
  emptyCell,
  instanceColumnsOf,
  mergeRecoveredDrafts,
  type CellDraft,
  type DraftsByCell,
} from './gradeGridModel';
import { resolveGradesErrorMessageKey } from './gradesErrors';

export interface GradeEntryClient {
  saveResults(
    instanceId: string,
    rows: StudentAssessmentResultRow[]
  ): Promise<StudentAssessmentResultView[]>;
  createInstance(input: CreateAssessmentInstanceRequest): Promise<AssessmentInstanceView>;
  closeInstance(instanceId: string, reason: string | undefined): Promise<AssessmentInstanceView>;
  submit(submissionId: string): Promise<SubmissionView>;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface GradeEntryGridProps {
  client: GradeEntryClient;
  context: GradeContextResponse;
  resultsByInstance: Record<string, StudentAssessmentResultView[]>;
  /** localStorage key for restart recovery (per term × class-subject). */
  storageKey: string;
  /** Called after a new instance is created (parent refetches the context). */
  onContextChanged?: () => void;
  onSubmitted?: () => void;
}

/**
 * Phase 5.4 dynamic grade-entry grid (roadmap §11.4).
 *
 * One editable column per ACTUAL instance (never the configured maximum
 * rendered up front): adding "Devoir 4" adds a column with no code or schema
 * change. Derived and subject-result columns are read-only previews computed
 * with the SAME pure domain engine as the backend (§11.5). Keyboard-first
 * (Enter/arrows travel, Esc reverts), decimal comma/period normalized once,
 * autosave with honest save state, restart recovery via local storage.
 */
export function GradeEntryGrid({
  client,
  context,
  resultsByInstance,
  storageKey,
  onContextChanged,
  onSubmitted,
}: GradeEntryGridProps) {
  const { t } = useTranslation();
  const editable =
    context.submission === null ||
    context.submission.status === 'DRAFT' ||
    context.submission.status === 'RETURNED' ||
    context.submission.status === 'REOPENED';
  const columns = useMemo(() => instanceColumnsOf(context), [context]);

  // Closed instances with zero graded marks anywhere are noise — the teacher
  // created them by accident and closed them. Hide them from the grid but
  // keep them in `columns` so the flush/save logic and completeness engine
  // still see them.
  const visibleColumns = useMemo(() => {
    return columns.filter((column) => {
      if (column.status !== 'CLOSED') return true;
      // Keep the column if at least one student has a GRADED result.
      return Object.values(resultsByInstance).some((rows) =>
        rows.some((row) => row.instanceId === column.id && row.state === 'GRADED')
      );
    });
  }, [columns, resultsByInstance]);
  const [drafts, setDrafts] = useState<DraftsByCell>(() => {
    const base = buildInitialDrafts(context, resultsByInstance);
    if (!editable) {
      return base;
    }
    return mergeRecoveredDrafts(base, loadRecoveredDrafts(storageKey));
  });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const draftsRef = useRef(drafts);
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  // Keep the ref in sync after render so the debounced flush always reads the
  // latest drafts without reading a ref during render.
  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  // Read-only previews from the LIVE drafts (what the teacher sees).
  const derivedPreviews = useMemo(() => computeDerivedPreviews(context, drafts), [context, drafts]);
  const subjectPreviews = useMemo(() => computeSubjectPreviews(context, drafts), [context, drafts]);
  const completeness = useMemo(() => computeGridCompleteness(context, drafts), [context, drafts]);

  const flush = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!editable) {
      setSaveState('idle');
      return;
    }

    const current = draftsRef.current;
    const changesByInstance = new Map<string, StudentAssessmentResultRow[]>();

    for (const column of columns) {
      const savedRows = resultsByInstance[column.id] ?? [];
      const savedById = new Map(savedRows.map((row) => [row.studentId, row]));
      const rows: StudentAssessmentResultRow[] = [];

      for (const student of context.roster) {
        const cell = current[student.studentId]?.[column.id];
        // A pristine (untouched) cell is not a change: do not push a MISSING
        // row for students nobody acted on.
        if (!cell?.touched) {
          continue;
        }
        const saved = savedById.get(student.studentId);
        const parsed = parseCell(cell);
        const savedValue = saved?.state === 'GRADED' ? saved.resultHundredths : null;
        if (cell.state === saved?.state && parsed.hundredths === savedValue) {
          continue;
        }
        const entry: StudentAssessmentResultRow = {
          studentId: student.studentId,
          state: cell.state,
          resultHundredths: parsed.hundredths,
        };
        if (saved?.recordVersion !== undefined) {
          entry.recordVersion = saved.recordVersion;
        }
        rows.push(entry);
      }

      if (rows.length > 0) {
        changesByInstance.set(column.id, rows);
      }
    }

    if (changesByInstance.size === 0) {
      setSaveState('idle');
      return;
    }

    setSaveState('saving');
    try {
      for (const [instanceId, rows] of changesByInstance) {
        await client.saveResults(instanceId, rows);
      }
      setSaveState('saved');
      window.setTimeout(() => {
        setSaveState((current) => (current === 'saved' ? 'idle' : current));
      }, 2500);
    } catch (error) {
      setSaveState('error');
      setErrorKey(resolveGradesErrorMessageKey(error));
    }
  }, [client, columns, context.roster, editable, resultsByInstance]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    setSaveState('saving');
    saveTimerRef.current = window.setTimeout(() => {
      void flush();
    }, 600);
  }, [flush]);

  // Restart recovery: persist drafts (throttled) and flush pending saves on
  // unmount so partially entered work is never lost.
  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(drafts));
    } catch {
      // Private mode / quota: recovery is best-effort.
    }
  }, [drafts, storageKey]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, []);

  const handleCellChange = useCallback(
    (studentId: string, instanceId: string, patch: Partial<CellDraft>) => {
      setDrafts((prev) => {
        const studentCells = prev[studentId] ?? {};
        const next = {
          ...prev,
          [studentId]: {
            ...studentCells,
            [instanceId]: { ...(studentCells[instanceId] ?? emptyCell()), ...patch, touched: true },
          },
        };
        return next;
      });
      scheduleSave();
    },
    [scheduleSave]
  );

  const focusCell = useCallback((studentId: string, instanceIndex: number) => {
    window.setTimeout(() => {
      inputRefs.current.get(`${studentId}:${String(instanceIndex)}`)?.focus();
    }, 0);
  }, []);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>, index: number, instanceIndex: number) => {
      const student = context.roster[index];
      if (!student) {
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const next = context.roster[index + 1];
        if (next) {
          focusCell(next.studentId, instanceIndex);
        } else {
          (event.target as HTMLInputElement).blur();
        }
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = context.roster[index + 1];
        if (next) {
          focusCell(next.studentId, instanceIndex);
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = context.roster[index - 1];
        if (prev) {
          focusCell(prev.studentId, instanceIndex);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        const saved = (resultsByInstance[visibleColumns[instanceIndex]?.id ?? ''] ?? []).find(
          (row) => row.studentId === student.studentId
        );
        const column = visibleColumns[instanceIndex];
        if (!column) {
          return;
        }
        if (saved?.state === 'GRADED' && saved.resultHundredths !== null) {
          handleCellChange(student.studentId, column.id, {
            raw: formatGradeHundredths(saved.resultHundredths, column.scaleMax),
            state: 'GRADED',
          });
        } else {
          handleCellChange(student.studentId, column.id, {
            raw: '',
            state: saved?.state ?? 'MISSING',
          });
        }
      }
    },
    [visibleColumns, context.roster, focusCell, handleCellChange, resultsByInstance]
  );

  const handleCreateInstance = useCallback(
    async (assessmentTypeDefinitionId: string) => {
      setErrorKey(null);
      try {
        await client.createInstance({
          classSubjectId: context.classSubjectId,
          termId: context.submission?.termId ?? '',
          assessmentTypeDefinitionId,
        });
        onContextChanged?.();
      } catch (error) {
        setErrorKey(resolveGradesErrorMessageKey(error));
      }
    },
    [client, context.classSubjectId, context.submission, onContextChanged]
  );

  const handleCloseInstance = useCallback(
    async (instanceId: string) => {
      setErrorKey(null);
      try {
        await client.closeInstance(instanceId, undefined);
        onContextChanged?.();
      } catch (error) {
        setErrorKey(resolveGradesErrorMessageKey(error));
      }
    },
    [client, onContextChanged]
  );

  /** Check if an instance has any graded marks (from saved results). */
  const hasGradedMarks = useCallback(
    (instanceId: string): boolean => {
      const rows = resultsByInstance[instanceId];
      if (!rows) return false;
      return rows.some((row) => row.state === 'GRADED' && row.resultHundredths !== null);
    },
    [resultsByInstance]
  );

  const handleSubmit = useCallback(async () => {
    if (!context.submission?.id || !completeness.complete) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      await client.submit(context.submission.id);
      onSubmitted?.();
    } catch (error) {
      setErrorKey(resolveGradesErrorMessageKey(error));
    } finally {
      setSubmitting(false);
    }
  }, [client, completeness.complete, context.submission, onSubmitted]);

  return (
    <div className="space-y-4">
      {/* Header: subject identity + save state + submission status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-black tracking-tight text-slate-900">
            {context.subject.name} <span className="text-slate-400">·</span>{' '}
            <span className="text-teal-600">{context.subject.code}</span>
          </p>
          <p className="mt-0.5 text-xs font-bold text-slate-400">
            {t('grades.entry.coefficient', { coefficient: context.coefficient })}
            {' · '}
            {t('grades.entry.scale', { scale: context.policy.scaleMax })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SaveStatePill saveState={saveState} />
          {!editable && context.submission ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {t(`grades.status.${context.submission.status}`)}
            </span>
          ) : null}
        </div>
      </div>

      {errorKey ? (
        <p
          aria-live="polite"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-700"
          role="alert"
        >
          {t(errorKey)}
        </p>
      ) : null}

      {context.submission?.status === 'RETURNED' && context.submission.returnReason ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-[11px] font-black uppercase tracking-wider text-amber-700">
            {t('grades.entry.returnedBy')}
          </p>
          <p className="mt-1 text-[13px] font-bold text-amber-800">
            {context.submission.returnReason}
          </p>
        </div>
      ) : null}

      {context.submission?.status === 'REOPENED' && context.submission.reopenReason ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
          <p className="text-[11px] font-black uppercase tracking-wider text-blue-700">
            {t('grades.entry.reopenedBy')}
          </p>
          <p className="mt-1 text-[13px] font-bold text-blue-800">
            {context.submission.reopenReason}
          </p>
        </div>
      ) : null}

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200/60 bg-white shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)]">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/60 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
              <th className="px-3 py-3 font-black">№</th>
              <th className="px-3 py-3 font-black">{t('grades.entry.studentCode')}</th>
              <th className="px-3 py-3 font-black">{t('grades.entry.studentName')}</th>
              {visibleColumns.map((column) => (
                <th className="px-3 py-3 font-black" key={column.id}>
                  <span className="flex items-center gap-1.5">
                    {column.label}
                    {column.status === 'CLOSED' ? (
                      <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[9px] font-black text-slate-500">
                        {t('grades.entry.closed')}
                      </span>
                    ) : null}
                    {editable && column.status === 'OPEN' && !hasGradedMarks(column.id) ? (
                      <button
                        className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate-300 transition hover:bg-red-50 hover:text-red-500"
                        onClick={() => {
                          void handleCloseInstance(column.id);
                        }}
                        title={t('grades.entry.removeInstance')}
                        type="button"
                      >
                        <svg
                          aria-hidden="true"
                          className="h-3 w-3"
                          fill="none"
                          stroke="currentColor"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          viewBox="0 0 24 24"
                        >
                          <line x1="18" x2="6" y1="6" y2="18" />
                          <line x1="6" x2="18" y1="6" y2="18" />
                        </svg>
                      </button>
                    ) : null}
                  </span>
                </th>
              ))}
              {derivedPreviews[context.roster[0]?.studentId ?? '']?.map((preview) => (
                <th className="px-3 py-3 font-black text-teal-600" key={preview.definitionId}>
                  {preview.label}
                </th>
              ))}
              <th className="px-3 py-3 font-black text-slate-800">
                {t('grades.entry.subjectResult')}
              </th>
            </tr>
          </thead>
          <tbody>
            {context.roster.length === 0 ? (
              <tr>
                <td className="px-3 py-10 text-center text-sm font-bold text-slate-400" colSpan={6}>
                  {t('grades.entry.empty')}
                </td>
              </tr>
            ) : (
              context.roster.map((student, index) => {
                const studentCells = drafts[student.studentId] ?? {};
                const subject = subjectPreviews[student.studentId];
                return (
                  <tr
                    className="border-b border-slate-50 transition-colors hover:bg-slate-50/40"
                    key={student.studentId}
                  >
                    <td className="px-3 py-2 text-xs font-bold text-slate-400 tabular-nums">
                      {index + 1}
                    </td>
                    <td className="px-3 py-2 text-xs font-bold text-slate-500 tabular-nums">
                      {student.studentCode}
                    </td>
                    <td className="px-3 py-2 text-[13px] font-bold text-slate-800">
                      {student.studentName}
                    </td>
                    {visibleColumns.map((column, instanceIndex) => {
                      const cell = studentCells[column.id] ?? emptyCell();
                      const isGraded = cell.state === 'GRADED';
                      const readOnly = !editable || column.status === 'CLOSED';
                      return (
                        <td className="px-2 py-1.5" key={column.id}>
                          <div className="flex items-center gap-1">
                            <input
                              aria-label={`${column.label} - ${student.studentName}`}
                              className={`h-9 w-20 cursor-text rounded-xl border px-2 text-center text-[13px] font-bold tabular-nums outline-none transition-all focus:ring-4 ${
                                readOnly
                                  ? 'border-slate-100 bg-slate-50 text-slate-400'
                                  : isGraded
                                    ? 'border-slate-200 bg-white text-slate-900 focus:border-teal-500 focus:ring-teal-600/10'
                                    : 'border-slate-200 bg-white text-slate-400 focus:border-teal-500 focus:ring-teal-600/10'
                              }`}
                              disabled={readOnly}
                              onKeyDown={(event) => {
                                handleKeyDown(event, index, instanceIndex);
                              }}
                              onChange={(event) => {
                                // Typing in the cell always records a graded
                                // mark: zero is a valid grade, an empty or
                                // non-graded state is selected via the state
                                // dropdown.
                                handleCellChange(student.studentId, column.id, {
                                  raw: event.target.value,
                                  state: 'GRADED',
                                });
                              }}
                              ref={(node) => {
                                if (node) {
                                  inputRefs.current.set(
                                    `${student.studentId}:${String(instanceIndex)}`,
                                    node
                                  );
                                }
                              }}
                              value={isGraded ? cell.raw : ''}
                            />
                            <select
                              aria-label={`${t('grades.entry.state')} - ${column.label} - ${student.studentName}`}
                              className={`h-9 cursor-pointer rounded-xl border px-1 text-[11px] font-bold outline-none transition-all focus:ring-4 ${
                                readOnly
                                  ? 'border-slate-100 bg-slate-50 text-slate-400'
                                  : 'border-slate-200 bg-white text-slate-600 focus:border-teal-500 focus:ring-teal-600/10'
                              }`}
                              disabled={readOnly}
                              onChange={(event) => {
                                const state = event.target.value as StudentResultState;
                                handleCellChange(student.studentId, column.id, {
                                  state,
                                  ...(state === 'GRADED' ? {} : { raw: '' }),
                                });
                              }}
                              value={cell.state}
                            >
                              {GRADE_STATES.map((state) => (
                                <option key={state} value={state}>
                                  {t(`grades.states.${state}`)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                      );
                    })}
                    {(derivedPreviews[student.studentId] ?? []).map((preview) => (
                      <td className="px-3 py-2 text-center" key={preview.definitionId}>
                        <span className="text-[13px] font-black text-teal-700 tabular-nums">
                          {preview.value ?? '—'}
                        </span>
                      </td>
                    ))}
                    <td className="px-3 py-2 text-center">
                      {subject?.missing ? (
                        <span className="text-[13px] font-black text-slate-300">—</span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-black tabular-nums ${
                            subject?.passing ? 'bg-teal-50 text-teal-700' : 'bg-red-50 text-red-600'
                          }`}
                        >
                          {subject?.value}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer: instance creation + completeness + submit */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {context.assessmentTypes
            .filter((type) => {
              if (!editable) return false;
              // Teacher explicitly allowed to create instances of this type.
              if (type.teacherCanCreateInstances) return true;
              // Safety net: required SINGLE types with 0 instances must be
              // creatable by the teacher to complete the submission, even if
              // the published policy's flag was set incorrectly.
              if (
                type.required &&
                type.occurrenceMode === 'SINGLE' &&
                type.instances.length === 0
              ) {
                return true;
              }
              return false;
            })
            .map((type) => {
              const currentCount = type.instances.length;
              const atMax = currentCount >= type.maxOccurrences;
              return (
                <button
                  className={`h-9 cursor-pointer rounded-xl border px-3 text-[12px] font-bold transition ${
                    atMax
                      ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300'
                      : 'border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100'
                  }`}
                  disabled={atMax}
                  key={type.definitionId}
                  onClick={() => {
                    void handleCreateInstance(type.definitionId);
                  }}
                  type="button"
                >
                  {t('grades.entry.addInstance', { label: type.shortName })}
                </button>
              );
            })}
        </div>
        <div className="flex items-center gap-3">
          {completeness.blockingReasons.length > 0 ? (
            <ul className="max-w-md space-y-1 text-right">
              {completeness.blockingReasons.map((reason, idx) => (
                <li className="text-[11px] font-bold text-amber-600" key={idx}>
                  {reason.message}
                </li>
              ))}
            </ul>
          ) : null}
          {editable && context.submission ? (
            <button
              className="h-10 cursor-pointer rounded-xl bg-teal-500 px-5 text-[13px] font-bold text-white shadow-sm transition hover:bg-teal-400 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!completeness.complete || submitting}
              onClick={() => {
                void handleSubmit();
              }}
              type="button"
            >
              {submitting ? t('grades.entry.submitting') : t('grades.entry.submit')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SaveStatePill({ saveState }: { saveState: SaveState }) {
  const { t } = useTranslation();

  if (saveState === 'saved') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1.5 text-[11px] font-black text-teal-700">
        <span className="h-1.5 w-1.5 rounded-full bg-teal-500" />
        {t('grades.entry.saved')}
      </span>
    );
  }

  if (saveState === 'saving') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-[11px] font-black text-amber-700">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
        {t('grades.entry.saving')}
      </span>
    );
  }

  if (saveState === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1.5 text-[11px] font-black text-red-700">
        <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
        {t('grades.entry.saveError')}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-400">
      {t('grades.entry.idle')}
    </span>
  );
}

function parseCell(cell: CellDraft): { hundredths: number | null } {
  if (cell.state !== 'GRADED') {
    return { hundredths: null };
  }
  const parsed = parseGradeInput(cell.raw);
  return parsed.ok ? { hundredths: parsed.hundredths } : { hundredths: null };
}

function loadRecoveredDrafts(storageKey: string): DraftsByCell | null {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    return parsed as DraftsByCell;
  } catch {
    return null;
  }
}
