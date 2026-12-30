import type {
  ClassroomView,
  ClassSubjectView,
  GradeContextResponse,
  PublicAuthUser,
  SetupStateResponse,
  StudentAssessmentResultView,
} from '@edutrack/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  listClassrooms,
  listClassSubjects,
  type ClassesRequestOptions,
} from '../classes/classesApi';
import {
  closeInstance,
  createInstance,
  fetchGradeContext,
  getOrCreateSubmission,
  listInstanceResults,
  saveInstanceResults,
  submitSubmission,
} from './gradesApi';
import { GradeEntryGrid, type GradeEntryClient } from './GradeEntryGrid';
import { resolveGradesErrorMessageKey } from './gradesErrors';
import { ValidationDashboard } from './ValidationDashboard';

export interface GradesModuleProps {
  apiBaseUrl: string | null;
  capabilityToken?: string;
  onSessionExpired?: () => void;
  setupState: SetupStateResponse;
  user: PublicAuthUser;
}

/**
 * Phase 5.4 grade-entry module (roadmap §11.4).
 *
 * Teachers see a dashboard of their assigned class-subjects with submission
 * status, then pick one to enter grades. SchoolMaster sees the full picker.
 */
export function GradesModule({
  apiBaseUrl,
  capabilityToken,
  onSessionExpired,
  setupState,
  user,
}: GradesModuleProps) {
  const { t } = useTranslation();
  const isTeacher = user.role === 'TEACHER';

  // SchoolMaster view toggle: validation dashboard vs grade entry.
  type MasterView = 'dashboard' | 'entry';
  const [masterView, setMasterView] = useState<MasterView>('dashboard');

  const [classrooms, setClassrooms] = useState<ClassroomView[]>([]);
  const [teacherClassSubjects, setTeacherClassSubjects] = useState<ClassSubjectView[]>([]);
  const [classSubjects, setClassSubjects] = useState<ClassSubjectView[]>([]);
  const [classroomId, setClassroomId] = useState(() => readNavParam('classroomId', isTeacher));
  const [subjectId, setSubjectId] = useState(() => readNavParam('subjectId', isTeacher));
  const [context, setContext] = useState<GradeContextResponse | null>(null);
  const [resultsByInstance, setResultsByInstance] = useState<
    Record<string, StudentAssessmentResultView[]>
  >({});
  const [loading, setLoading] = useState(true);
  const [loadingGrid, setLoadingGrid] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const requestOptions = useCallback(
    (): ClassesRequestOptions => (capabilityToken ? { capabilityToken } : {}),
    [capabilityToken]
  );

  const terms = setupState.terms;
  const defaultTermId = terms.find((term) => term.isCurrent)?.id ?? terms[0]?.id ?? '';
  const [termId, setTermId] = useState(defaultTermId);

  // -----------------------------------------------------------------------
  // Teacher: load assigned class-subjects first, then derive classrooms
  // -----------------------------------------------------------------------
  const loadTeacherAssignments = useCallback(async () => {
    if (!apiBaseUrl || !isTeacher) {
      return;
    }
    setLoading(true);
    setErrorKey(null);
    try {
      // Fetch the teacher's assigned class-subjects (userId resolves to teacher.id server-side).
      const assigned = await listClassSubjects(apiBaseUrl, { userId: user.id }, requestOptions());
      setTeacherClassSubjects(assigned);

      // Derive the unique classroom ids from the teacher's assignments.
      const classroomIds = [...new Set(assigned.map((cs) => cs.classSubject.classroomId))];

      if (classroomIds.length === 0) {
        setClassrooms([]);
        return;
      }

      // Fetch the actual classrooms for display (name, code, level).
      // Classroom names are cosmetic — if the list fails we still proceed.
      try {
        const allClassrooms = await listClassrooms(
          apiBaseUrl,
          { academicYearId: setupState.academicYear?.id, status: 'active', limit: 100, offset: 0 },
          requestOptions()
        );
        setClassrooms(allClassrooms.items.filter((c) => classroomIds.includes(c.classroom.id)));
      } catch {
        // Non-fatal: classroom names won't display but grade entry still works.
      }
    } catch (error) {
      setErrorKey(resolveGradesErrorMessageKey(error));
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, isTeacher, requestOptions, setupState.academicYear, user.id]);

  // -----------------------------------------------------------------------
  // SchoolMaster: load all classrooms
  // -----------------------------------------------------------------------
  const loadAllClassrooms = useCallback(async () => {
    if (!apiBaseUrl || isTeacher) {
      return;
    }
    setLoading(true);
    setErrorKey(null);
    try {
      const response = await listClassrooms(
        apiBaseUrl,
        { academicYearId: setupState.academicYear?.id, status: 'active', limit: 100, offset: 0 },
        requestOptions()
      );
      setClassrooms(response.items);
    } catch (error) {
      setErrorKey(resolveGradesErrorMessageKey(error));
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, isTeacher, requestOptions, setupState.academicYear]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      if (isTeacher) {
        void loadTeacherAssignments();
      } else {
        void loadAllClassrooms();
      }
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [isTeacher, loadTeacherAssignments, loadAllClassrooms]);

  // -----------------------------------------------------------------------
  // Load class-subjects for the selected classroom (SchoolMaster mode)
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!apiBaseUrl || !classroomId || isTeacher) {
      return;
    }
    const handle = window.setTimeout(() => {
      void (async () => {
        try {
          const items = await listClassSubjects(apiBaseUrl, { classroomId }, requestOptions());
          setClassSubjects(items);
        } catch (error: unknown) {
          setErrorKey(resolveGradesErrorMessageKey(error));
        }
      })();
    }, 0);

    return () => {
      window.clearTimeout(handle);
    };
  }, [apiBaseUrl, classroomId, isTeacher, requestOptions]);

  // -----------------------------------------------------------------------
  // Load the grade context + results + submission lock for the selection.
  // -----------------------------------------------------------------------
  const loadGrid = useCallback(
    async (nextSubjectId: string, nextTermId: string) => {
      if (!apiBaseUrl || !classroomId || !nextSubjectId || !nextTermId) {
        return;
      }
      setLoadingGrid(true);
      setErrorKey(null);
      try {
        const gradeContext = await fetchGradeContext(
          apiBaseUrl,
          { classroomId, subjectId: nextSubjectId, termId: nextTermId },
          requestOptions()
        );

        if (!gradeContext.configured) {
          setContext(gradeContext);
          setResultsByInstance({});
          return;
        }

        let submission = gradeContext.submission;
        submission ??= await getOrCreateSubmission(
          apiBaseUrl,
          { classSubjectId: gradeContext.classSubjectId, termId: nextTermId },
          requestOptions()
        );
        setContext({ ...gradeContext, submission });

        const instances = gradeContext.assessmentTypes.flatMap((type) => type.instances);
        const results: Record<string, StudentAssessmentResultView[]> = {};
        await Promise.all(
          instances.map(async (instance) => {
            const payload = await listInstanceResults(apiBaseUrl, instance.id, requestOptions());
            results[instance.id] = payload.results;
          })
        );
        setResultsByInstance(results);
      } catch (error: unknown) {
        setErrorKey(resolveGradesErrorMessageKey(error));
        if (isSessionExpiredError(error) && onSessionExpired) {
          onSessionExpired();
        }
      } finally {
        setLoadingGrid(false);
      }
    },
    [apiBaseUrl, classroomId, onSessionExpired, requestOptions]
  );

  const handleSubjectChange = useCallback(
    (nextSubjectId: string) => {
      setSubjectId(nextSubjectId);
      setContext(null);
      setResultsByInstance({});
      void loadGrid(nextSubjectId, termId);
    },
    [loadGrid, termId]
  );

  const handleTermChange = useCallback(
    (nextTermId: string) => {
      setTermId(nextTermId);
      setContext(null);
      setResultsByInstance({});
      if (subjectId) {
        void loadGrid(subjectId, nextTermId);
      }
    },
    [loadGrid, subjectId]
  );

  const gridClient = useMemo<GradeEntryClient>(
    () => ({
      saveResults: (instanceId, rows) => {
        if (!apiBaseUrl) {
          throw new Error('apiBaseUrl missing');
        }
        return saveInstanceResults(apiBaseUrl, instanceId, rows, requestOptions());
      },
      createInstance: (input) => {
        if (!apiBaseUrl) {
          throw new Error('apiBaseUrl missing');
        }
        return createInstance(apiBaseUrl, input, requestOptions());
      },
      closeInstance: (instanceId, reason) => {
        if (!apiBaseUrl) {
          throw new Error('apiBaseUrl missing');
        }
        return closeInstance(apiBaseUrl, instanceId, reason, requestOptions());
      },
      submit: (submissionId) => {
        if (!apiBaseUrl) {
          throw new Error('apiBaseUrl missing');
        }
        return submitSubmission(apiBaseUrl, submissionId, requestOptions());
      },
    }),
    [apiBaseUrl, requestOptions]
  );

  const reloadGrid = useCallback(() => {
    if (subjectId && termId) {
      void loadGrid(subjectId, termId);
    }
  }, [loadGrid, subjectId, termId]);

  const storageKey = useMemo(() => {
    const subject = classSubjects.find((item) => item.classSubject.subjectId === subjectId);
    return `edutrack-grade-draft-${subject?.classSubject.id ?? 'none'}-${termId}`;
  }, [classSubjects, subjectId, termId]);

  const gridContext = context?.configured ? context : null;

  // -----------------------------------------------------------------------
  // When teacher selects a classroom+subject from nav, load the grid.
  // -----------------------------------------------------------------------
  useEffect(() => {
    if (!(isTeacher && classroomId && subjectId && !loadingGrid && !context)) {
      return;
    }
    const handle = window.setTimeout(() => {
      void loadGrid(subjectId, termId);
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [context, isTeacher, loadGrid, loadingGrid, classroomId, subjectId, termId]);

  // -----------------------------------------------------------------------
  // Teacher: pick a class-subject from the dashboard to enter grades
  // -----------------------------------------------------------------------
  const handleTeacherClassSubjectSelect = useCallback(
    (cs: ClassSubjectView) => {
      setClassroomId(cs.classSubject.classroomId);
      setSubjectId(cs.classSubject.subjectId);
      setContext(null);
      setResultsByInstance({});
      void (async () => {
        setLoadingGrid(true);
        try {
          await loadGrid(cs.classSubject.subjectId, termId);
        } finally {
          setLoadingGrid(false);
        }
      })();
    },
    [loadGrid, termId]
  );

  // If a teacher has selected a class-subject for entry, show the grid.
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- || is intentional: gridContext is object|null, loadingGrid is boolean
  const showGrid = isTeacher && subjectId && classroomId && (gridContext || loadingGrid);
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- same rationale
  const showMasterGrid = !isTeacher && classroomId && subjectId && (gridContext || loadingGrid);

  const selectClassName =
    'h-11 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 text-[13px] font-bold text-slate-700 shadow-[inset_0_2px_4px_rgba(0,0,0,0.02)] outline-none transition-all hover:border-slate-300 focus:border-teal-500 focus:ring-4 focus:ring-teal-600/10';

  // For the SchoolMaster: determine if we're in grade-entry mode.
  const masterInEntry = !isTeacher && showMasterGrid;
  const masterOnDashboard = !isTeacher && masterView === 'dashboard' && !masterInEntry;

  return (
    <div className="space-y-5 p-5 lg:p-6">
      {/* Header — adapts to the current view */}
      <div>
        {masterOnDashboard ? (
          <>
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-teal-600">
              {t('grades.dashboard.subtitle')}
            </p>
            <h2 className="mt-1 text-xl font-black tracking-tight text-slate-900">
              {t('grades.dashboard.title')}
            </h2>
            <p className="mt-1 text-[12px] font-semibold text-slate-400">
              {t('grades.dashboard.description')}
            </p>
          </>
        ) : (
          <>
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-teal-600">
              {t('grades.moduleEyebrow')}
            </p>
            <h2 className="mt-1 text-xl font-black tracking-tight text-slate-900">
              {t('grades.title')}
            </h2>
            <p className="mt-1 text-[12px] font-semibold text-slate-400">
              {t('grades.moduleHint')}
            </p>
          </>
        )}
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

      {/* ── Teacher dashboard ─────────────────────────────────────────────── */}
      {isTeacher && !showGrid && !loading && (
        <div className="space-y-4">
          {/* Term picker */}
          <div className="flex items-end gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-bold text-slate-800">
                {t('grades.picker.term')}
              </span>
              <select
                className={selectClassName}
                onChange={(event) => {
                  setTermId(event.target.value);
                }}
                value={termId}
              >
                {terms.map((term) => (
                  <option key={term.id} value={term.id}>
                    {term.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Assigned class-subjects */}
          {teacherClassSubjects.length === 0 && (
            <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
              <p className="text-sm font-bold text-slate-500">{t('grades.noAssignedClasses')}</p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {teacherClassSubjects.map((cs) => {
              const classroom = classrooms.find(
                (c) => c.classroom.id === cs.classSubject.classroomId
              );
              return (
                <button
                  key={cs.classSubject.id}
                  className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition-all hover:border-teal-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-teal-400 focus:ring-offset-2"
                  onClick={() => {
                    handleTeacherClassSubjectSelect(cs);
                  }}
                  type="button"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="text-[15px] font-black text-slate-900 group-hover:text-teal-700">
                      {cs.subjectCode}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                      {t('grades.coefficient')} {String(cs.classSubject.coefficient)}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] font-semibold text-slate-500">{cs.subjectName}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {classroom?.classroom.name ?? classroom?.classroom.code ?? '—'}
                  </p>
                  {!cs.classSubject.isRequired && (
                    <span className="mt-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-600">
                      {t('grades.optional')}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Teacher grid (after selecting a class-subject) ─────────────────── */}
      {isTeacher && showGrid && (
        <div className="space-y-4">
          <button
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-[13px] font-bold text-slate-600 transition hover:border-slate-300 hover:text-slate-800"
            onClick={() => {
              setClassroomId('');
              setSubjectId('');
              setContext(null);
              setResultsByInstance({});
            }}
            type="button"
          >
            ← {t('grades.backToDashboard')}
          </button>

          <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
            <span className="text-[15px] font-black text-slate-900">
              {classSubjects.find((cs) => cs.classSubject.subjectId === subjectId)?.subjectCode ??
                teacherClassSubjects.find((cs) => cs.classSubject.subjectId === subjectId)
                  ?.subjectCode ??
                ''}
            </span>
            <span className="text-[12px] text-slate-400">•</span>
            <span className="text-[12px] font-semibold text-slate-500">
              {classrooms.find((c) => c.classroom.id === classroomId)?.classroom.name ?? ''}
            </span>
            <span className="text-[12px] text-slate-400">•</span>
            <span className="text-[12px] font-semibold text-slate-500">
              {terms.find((term) => term.id === termId)?.label ?? ''}
            </span>
          </div>

          {loadingGrid ? (
            <div className="flex h-40 items-center justify-center">
              <p className="text-[13px] font-bold text-slate-400">{t('grades.loading')}</p>
            </div>
          ) : gridContext ? (
            <GradeEntryGrid
              client={gridClient}
              context={gridContext}
              onContextChanged={() => {
                reloadGrid();
              }}
              onSubmitted={() => {
                reloadGrid();
              }}
              resultsByInstance={resultsByInstance}
              storageKey={storageKey}
            />
          ) : context?.configured === false ? (
            <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
              <p className="text-sm font-bold text-slate-500">
                {t('grades.errors.policyNotResolved')}
              </p>
            </div>
          ) : null}
        </div>
      )}

      {/* ── SchoolMaster view toggle + pickers ────────────────────────────── */}
      {!isTeacher && !showMasterGrid && (
        <div className="space-y-4">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 w-fit">
            <button
              className={`rounded-lg px-4 py-2 text-[12px] font-bold transition ${
                masterView === 'dashboard'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
              onClick={() => setMasterView('dashboard')}
              type="button"
            >
              {t('grades.dashboard.viewToggle')}
            </button>
            <button
              className={`rounded-lg px-4 py-2 text-[12px] font-bold transition ${
                masterView === 'entry'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
              onClick={() => setMasterView('entry')}
              type="button"
            >
              {t('grades.picker.viewToggle')}
            </button>
          </div>

          {masterView === 'dashboard' && (
            <ValidationDashboard
              apiBaseUrl={apiBaseUrl}
              capabilityToken={capabilityToken}
              onNavigateToGradeEntry={(classroomId, subjectId) => {
                setMasterView('entry');
                setClassroomId(classroomId);
                handleSubjectChange(subjectId);
              }}
              onSessionExpired={onSessionExpired}
              termId={termId}
            />
          )}

          {masterView === 'entry' && !showMasterGrid && (
            <div className="space-y-4">
              <button
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-[13px] font-bold text-slate-600 transition hover:border-slate-300 hover:text-slate-800"
                onClick={() => {
                  setMasterView('dashboard');
                  setClassroomId('');
                  setSubjectId('');
                  setContext(null);
                }}
                type="button"
              >
                ← {t('grades.dashboard.backToDashboard')}
              </button>
              <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-slate-800">
              {t('grades.picker.classroom')}
            </span>
            <select
              className={selectClassName}
              onChange={(event) => {
                setClassroomId(event.target.value);
                setSubjectId('');
                setContext(null);
              }}
              value={classroomId}
            >
              <option value="">{t('grades.picker.chooseClassroom')}</option>
              {classrooms.map((classroom) => (
                <option key={classroom.classroom.id} value={classroom.classroom.id}>
                  {classroom.classroom.name ?? classroom.classroom.code}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-slate-800">
              {t('grades.picker.subject')}
            </span>
            <select
              className={selectClassName}
              disabled={!classroomId}
              onChange={(event) => {
                handleSubjectChange(event.target.value);
              }}
              value={subjectId}
            >
              <option value="">{t('grades.picker.chooseSubject')}</option>
              {classSubjects.map((item) => (
                <option key={item.classSubject.id} value={item.classSubject.subjectId}>
                  {item.subjectCode} - {item.subjectName}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-slate-800">{t('grades.picker.term')}</span>
            <select
              className={selectClassName}
              onChange={(event) => {
                handleTermChange(event.target.value);
              }}
              value={termId}
            >
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.label}
                </option>
              ))}
            </select>
          </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── SchoolMaster grid ─────────────────────────────────────────────── */}
      {!isTeacher && (
        <div>
          {loading || loadingGrid ? (
            <div className="flex h-40 items-center justify-center">
              <p className="text-[13px] font-bold text-slate-400">{t('grades.loading')}</p>
            </div>
          ) : null}

          {!loading && !loadingGrid && context?.configured === false ? (
            <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
              <p className="text-sm font-bold text-slate-500">
                {t('grades.errors.policyNotResolved')}
              </p>
            </div>
          ) : null}

          {!loading && !loadingGrid && gridContext ? (
            <GradeEntryGrid
              client={gridClient}
              context={gridContext}
              onContextChanged={() => {
                reloadGrid();
              }}
              onSubmitted={() => {
                reloadGrid();
              }}
              resultsByInstance={resultsByInstance}
              storageKey={storageKey}
            />
          ) : null}

          {!loading && !loadingGrid && !context && !classroomId && masterView !== 'dashboard' && (
            <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
              <p className="text-sm font-bold text-slate-400">{t('grades.empty')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function isSessionExpiredError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'INVALID_ACCESS_TOKEN'
  );
}

/** Read one key from the teacher dashboard navigation sessionStorage cache. */
let _navCache: { classroomId: string; subjectId: string } | null | undefined;
function readNavParam(key: 'classroomId' | 'subjectId', isTeacher: boolean): string {
  if (!isTeacher) {
    return '';
  }
  if (_navCache === undefined) {
    try {
      const raw = sessionStorage.getItem('edutrack-grades-nav');
      _navCache = raw ? (JSON.parse(raw) as { classroomId: string; subjectId: string }) : null;
      sessionStorage.removeItem('edutrack-grades-nav');
    } catch {
      _navCache = null;
      sessionStorage.removeItem('edutrack-grades-nav');
    }
  }
  return _navCache?.[key] ?? '';
}
