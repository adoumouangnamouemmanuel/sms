import type {
  ClassroomView,
  ClassSubjectView,
  PublicAuthUser,
  SetupStateResponse,
} from '@edutrack/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  listClassrooms,
  listClassSubjects,
  type ClassesRequestOptions,
} from '../classes/classesApi';

export interface TeacherDashboardProps {
  apiBaseUrl: string | null;
  capabilityToken?: string;
  setupState: SetupStateResponse;
  user: PublicAuthUser;
  onNavigateToGrades: (classroomId: string, subjectId: string) => void;
}

/**
 * Teacher-specific dashboard (roadmap §11.4).
 * Shows assigned class-subjects with classroom names and a quick-action
 * to enter grades. No admin KPIs — those are irrelevant to teachers.
 */
export function TeacherDashboard({
  apiBaseUrl,
  capabilityToken,
  setupState,
  user,
  onNavigateToGrades,
}: TeacherDashboardProps) {
  const { t } = useTranslation();
  const [assignments, setAssignments] = useState<ClassSubjectView[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomView[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const requestOptions: ClassesRequestOptions = useMemo(
    () => (capabilityToken ? { capabilityToken } : {}),
    [capabilityToken]
  );

  const currentTerm = setupState.terms.find((term) => term.isCurrent);

  const load = useCallback(async () => {
    if (!apiBaseUrl) {
      return;
    }
    setLoading(true);
    setErrorKey(null);
    try {
      // userId resolves to teacher.id server-side
      const assigned = await listClassSubjects(apiBaseUrl, { userId: user.id }, requestOptions);
      setAssignments(assigned);

      // Classroom names are cosmetic — if the list fails we still show the
      // assigned subjects so the teacher can enter grades.
      const classroomIds = [...new Set(assigned.map((cs) => cs.classSubject.classroomId))];
      if (classroomIds.length > 0) {
        try {
          const allClassrooms = await listClassrooms(
            apiBaseUrl,
            {
              academicYearId: setupState.academicYear?.id,
              status: 'active',
              limit: 100,
              offset: 0,
            },
            requestOptions
          );
          setClassrooms(allClassrooms.items.filter((c) => classroomIds.includes(c.classroom.id)));
        } catch {
          // Non-fatal: classroom names won't display but assignments still work.
        }
      }
    } catch {
      setErrorKey('dashboard.errors.unavailable');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, requestOptions, setupState.academicYear, user.id]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(handle);
    };
  }, [load]);

  const classroomMap = useMemo(() => {
    const map = new Map<string, ClassroomView>();
    for (const c of classrooms) {
      map.set(c.classroom.id, c);
    }
    return map;
  }, [classrooms]);

  // Group assignments by classroom.
  const byClassroom = useMemo(() => {
    const groups = new Map<string, ClassSubjectView[]>();
    for (const cs of assignments) {
      const cid = cs.classSubject.classroomId;
      const list = groups.get(cid) ?? [];
      list.push(cs);
      groups.set(cid, list);
    }
    return groups;
  }, [assignments]);

  return (
    <div className="space-y-6">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-[32px] bg-slate-950 p-8 text-white shadow-2xl lg:p-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-teal-500/20 blur-[80px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-indigo-500/20 blur-[80px]"
        />
        <div className="relative z-10 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-bold uppercase tracking-widest text-teal-200 backdrop-blur-md">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-teal-500" />
              </span>
              {setupState.academicYear?.label ?? ''}
              {currentTerm ? ` · ${currentTerm.label}` : ''}
            </div>
            <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">
              {t('teacherDashboard.greeting', { name: firstNameOf(user.username) })}
            </h1>
            <p className="mt-3 text-sm font-medium leading-relaxed text-slate-400 sm:text-base sm:leading-relaxed">
              {t('teacherDashboard.subtitle', {
                count: assignments.length,
              })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {assignments.length > 0 && (
              <button
                className="group relative inline-flex cursor-pointer items-center justify-center overflow-hidden rounded-2xl bg-teal-500 px-6 py-3.5 text-sm font-bold text-white shadow-[0_0_40px_-10px_rgba(20,184,166,0.5)] transition-all hover:scale-105 hover:bg-teal-400 hover:shadow-[0_0_60px_-15px_rgba(20,184,166,0.7)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-300"
                onClick={() => {
                  const first = assignments[0];
                  if (first) {
                    onNavigateToGrades(
                      first.classSubject.classroomId,
                      first.classSubject.subjectId
                    );
                  }
                }}
                type="button"
              >
                <span className="relative z-10">{t('teacherDashboard.actions.enterGrades')}</span>
                <div className="absolute inset-0 -z-10 bg-[linear-gradient(45deg,transparent_25%,rgba(255,255,255,0.2)_50%,transparent_75%,transparent_100%)] bg-[length:250%_250%,100%_100%] bg-[position:-100%_0,0_0] bg-no-repeat transition-[background-position_0s_ease] group-hover:bg-[position:200%_0,0_0] group-hover:duration-[1500ms]" />
              </button>
            )}
          </div>
        </div>
      </section>

      {errorKey ? (
        <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700 shadow-sm">
          <svg
            className="h-5 w-5 shrink-0 text-red-500"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          {t(errorKey)}
        </div>
      ) : null}

      {/* ── KPI strip ────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          icon={<ClassIcon />}
          label={t('teacherDashboard.kpis.assignedClasses')}
          value={byClassroom.size}
          tone="teal"
        />
        <StatCard
          icon={<SubjectIcon />}
          label={t('teacherDashboard.kpis.assignedSubjects')}
          value={assignments.length}
          tone="indigo"
        />
        <StatCard
          icon={<TermIcon />}
          label={t('teacherDashboard.kpis.currentTerm')}
          value={currentTerm?.label ?? '—'}
          tone="sky"
          isText
        />
      </div>

      {/* ── Assigned classes ─────────────────────────────────────────────── */}
      <section className="rounded-[32px] border border-slate-200/60 bg-white p-6 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)] lg:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-600 ring-1 ring-teal-100/50">
            <ClassIcon />
          </div>
          <h2 className="text-base font-black tracking-tight text-slate-900">
            {t('teacherDashboard.assignedClasses.title')}
          </h2>
        </div>

        {loading ? (
          <div className="flex h-32 items-center justify-center">
            <p className="text-[13px] font-bold text-slate-400">{t('grades.loading')}</p>
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
            <p className="text-sm font-bold text-slate-500">{t('grades.noAssignedClasses')}</p>
          </div>
        ) : (
          <div className="space-y-6">
            {[...byClassroom.entries()].map(([classroomId, classSubjects]) => {
              const classroom = classroomMap.get(classroomId);
              return (
                <div key={classroomId}>
                  <div className="mb-3 flex items-center gap-2">
                    <h3 className="text-[15px] font-black text-slate-800">
                      {classroom?.classroom.name ?? classroom?.classroom.code ?? '—'}
                    </h3>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500">
                      {String(classSubjects.length)}{' '}
                      {t('teacherDashboard.assignedClasses.subjectsCount')}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {classSubjects.map((cs) => (
                      <button
                        key={cs.classSubject.id}
                        className="group flex flex-col items-start rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition-all hover:border-teal-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-teal-400 focus:ring-offset-2"
                        onClick={() => {
                          onNavigateToGrades(
                            cs.classSubject.classroomId,
                            cs.classSubject.subjectId
                          );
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
                        <p className="mt-1 text-[12px] font-semibold text-slate-500">
                          {cs.subjectName}
                        </p>
                        <div className="mt-3 flex items-center gap-2">
                          <svg
                            className="h-4 w-4 text-teal-500"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth={2}
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                            />
                          </svg>
                          <span className="text-[11px] font-bold text-teal-600 group-hover:text-teal-700">
                            {t('teacherDashboard.assignedClasses.enterGrades')}
                          </span>
                        </div>
                        {!cs.classSubject.isRequired && (
                          <span className="mt-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-600">
                            {t('grades.optional')}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function firstNameOf(username: string): string {
  const first = username.split(/[\s._-]/).find(Boolean);
  return first ?? username;
}

// ---------------------------------------------------------------------------
// Stat card
// ---------------------------------------------------------------------------

const STAT_TONES = {
  teal: 'from-teal-50 to-teal-100/50 text-teal-600 ring-teal-200/50',
  indigo: 'from-indigo-50 to-indigo-100/50 text-indigo-600 ring-indigo-200/50',
  sky: 'from-sky-50 to-sky-100/50 text-sky-600 ring-sky-200/50',
} as const;

function StatCard({
  icon,
  label,
  value,
  tone,
  isText,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  tone: keyof typeof STAT_TONES;
  isText?: boolean;
}) {
  return (
    <div className="flex items-center gap-4 rounded-[24px] border border-slate-200/60 bg-white p-5 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)]">
      <div
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ring-1 ${STAT_TONES[tone]}`}
      >
        {icon}
      </div>
      <div>
        <p className="text-[11px] font-black uppercase tracking-widest text-slate-400">{label}</p>
        <p className="mt-1 text-xl font-black tabular-nums leading-none text-slate-900">
          {isText ? value : String(value)}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

function ClassIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      viewBox="0 0 24 24"
    >
      <path d="M4 19.5A2.5 2.5 0 016.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
    </svg>
  );
}

function SubjectIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      viewBox="0 0 24 24"
    >
      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
      <path d="M6 12v5c3 3 9 3 12 0v-5" />
    </svg>
  );
}

function TermIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-6 w-6"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      viewBox="0 0 24 24"
    >
      <rect height="18" width="18" x="3" y="4" rx="2" ry="2" />
      <line x1="16" x2="16" y1="2" y2="6" />
      <line x1="8" x2="8" y1="2" y2="6" />
      <line x1="3" x2="21" y1="10" y2="10" />
    </svg>
  );
}
