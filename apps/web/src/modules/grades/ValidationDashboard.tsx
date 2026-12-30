import type { SubmissionDashboardRow } from '@edutrack/shared';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  fetchValidationDashboard,
  reopenSubmission,
  returnSubmission,
  validateSubmission,
  type GradesRequestOptions,
} from './gradesApi';
import { resolveGradesErrorMessageKey } from './gradesErrors';

export interface ValidationDashboardProps {
  apiBaseUrl: string | null;
  capabilityToken?: string | undefined;
  termId: string;
  /** Called when the user navigates to the grade entry view for a specific class-subject. */
  onNavigateToGradeEntry?: (classroomId: string, subjectId: string) => void;
  onSessionExpired?: (() => void) | undefined;
}

const STATUS_LABELS: Record<string, { fr: string; color: string }> = {
  DRAFT: { fr: 'Brouillon', color: 'bg-slate-100 text-slate-600' },
  SUBMITTED: { fr: 'Soumis', color: 'bg-amber-50 text-amber-700' },
  VALIDATED: { fr: 'Validé', color: 'bg-teal-50 text-teal-700' },
  RETURNED: { fr: 'Retourné', color: 'bg-red-50 text-red-600' },
  REOPENED: { fr: 'Rouvert', color: 'bg-blue-50 text-blue-600' },
};

/**
 * Phase 5.8 SchoolMaster validation dashboard (roadmap §11.8).
 * Shows all class-subjects with their submission status, coverage,
 * and action buttons (Valider, Retourner, Rouvrir).
 */
export function ValidationDashboard({
  apiBaseUrl,
  capabilityToken,
  termId,
  onNavigateToGradeEntry,
  onSessionExpired,
}: ValidationDashboardProps) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<SubmissionDashboardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  // Modal state for return/reopen reasons
  const [actionModal, setActionModal] = useState<{
    type: 'return' | 'reopen';
    submissionId: string;
    label: string;
  } | null>(null);
  const [reason, setReason] = useState('');
  const [acting, setActing] = useState(false);

  const options = useCallback(
    (): GradesRequestOptions => (capabilityToken ? { capabilityToken } : {}),
    [capabilityToken]
  );

  const loadDashboard = useCallback(async () => {
    if (!apiBaseUrl || !termId) return;
    setLoading(true);
    setErrorKey(null);
    try {
      const data = await fetchValidationDashboard(apiBaseUrl, termId, options());
      setRows(data);
    } catch (error) {
      if (isSessionExpired(error)) {
        onSessionExpired?.();
        return;
      }
      setErrorKey(resolveGradesErrorMessageKey(error));
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, termId, options, onSessionExpired]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleValidate = useCallback(
    async (submissionId: string) => {
      if (!apiBaseUrl) return;
      setActing(true);
      try {
        await validateSubmission(apiBaseUrl, submissionId, options());
        await loadDashboard();
      } catch {
        setErrorKey('grades.errors.generic');
      } finally {
        setActing(false);
      }
    },
    [apiBaseUrl, options, loadDashboard]
  );

  const handleReturn = useCallback(
    async (submissionId: string, returnReason: string) => {
      if (!apiBaseUrl) return;
      setActing(true);
      try {
        await returnSubmission(apiBaseUrl, submissionId, returnReason, options());
        await loadDashboard();
        setActionModal(null);
        setReason('');
      } catch {
        setErrorKey('grades.errors.generic');
      } finally {
        setActing(false);
      }
    },
    [apiBaseUrl, options, loadDashboard]
  );

  const handleReopen = useCallback(
    async (submissionId: string, reopenReason: string) => {
      if (!apiBaseUrl) return;
      setActing(true);
      try {
        await reopenSubmission(apiBaseUrl, submissionId, reopenReason, options());
        await loadDashboard();
        setActionModal(null);
        setReason('');
      } catch {
        setErrorKey('grades.errors.generic');
      } finally {
        setActing(false);
      }
    },
    [apiBaseUrl, options, loadDashboard]
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-black uppercase tracking-[0.14em] text-teal-600">
          {t('grades.dashboard.subtitle')}
        </p>
        <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-900">
          {t('grades.dashboard.title')}
        </h2>
        <p className="mt-1 text-[13px] text-slate-500">
          {t('grades.dashboard.description')}
        </p>
      </div>

      {errorKey && (
        <p
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-bold text-red-700"
          role="alert"
        >
          {t(errorKey)}
        </p>
      )}

      {loading ? (
        <div className="flex h-40 items-center justify-center">
          <p className="text-[13px] font-bold text-slate-400">{t('grades.loading')}</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-3xl border-2 border-dashed border-slate-200 py-12 text-center">
          <p className="text-sm font-bold text-slate-400">{t('grades.dashboard.empty')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/60 bg-white shadow-[0_2px_10px_-4px_rgba(0,0,0,0.05)]">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
                <th className="px-4 py-3">{t('grades.dashboard.classroom')}</th>
                <th className="px-4 py-3">{t('grades.dashboard.subject')}</th>
                <th className="px-4 py-3">{t('grades.dashboard.teacher')}</th>
                <th className="px-4 py-3 text-center">{t('grades.dashboard.students')}</th>
                <th className="px-4 py-3 text-center">{t('grades.dashboard.instances')}</th>
                <th className="px-4 py-3 text-center">{t('grades.dashboard.coverage')}</th>
                <th className="px-4 py-3">{t('grades.dashboard.status')}</th>
                <th className="px-4 py-3 text-right">{t('grades.dashboard.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const statusInfo = row.submissionStatus
                  ? STATUS_LABELS[row.submissionStatus]
                  : undefined;
                const coverage =
                  row.totalCellCount > 0
                    ? Math.round((row.gradedCellCount / row.totalCellCount) * 100)
                    : 0;

                return (
                  <tr
                    className="border-b border-slate-50 transition-colors hover:bg-slate-50/40"
                    key={row.classSubjectId}
                  >
                    <td className="px-4 py-3 text-[13px] font-bold text-slate-800">
                      {row.classroomName ?? row.classroomCode}
                    </td>
                    <td className="px-4 py-3 text-[13px] font-bold text-slate-800">
                      <span className="text-teal-600">{row.subjectCode}</span>
                      {row.subjectName && (
                        <span className="ml-1 text-slate-500">{row.subjectName}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[12px] text-slate-600">
                      {row.teacherName ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-center text-[13px] font-bold tabular-nums text-slate-700">
                      {row.studentCount}
                    </td>
                    <td className="px-4 py-3 text-center text-[13px] font-bold tabular-nums text-slate-700">
                      {row.instanceCount}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${coverage === 100 ? 'bg-teal-500' : coverage > 0 ? 'bg-amber-400' : 'bg-slate-200'}`}
                            style={{ width: `${coverage}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-bold tabular-nums text-slate-500">
                          {row.gradedCellCount}/{row.totalCellCount}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {statusInfo ? (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-black ${statusInfo.color}`}
                        >
                          {statusInfo.fr}
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400">
                          {t('grades.dashboard.noSubmission')}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {row.submissionId && row.submissionStatus === 'SUBMITTED' && (
                          <>
                            <button
                              className="rounded-lg bg-teal-500 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-teal-400 disabled:opacity-50"
                              disabled={acting}
                              onClick={() => {
                                void handleValidate(row.submissionId!);
                              }}
                              type="button"
                            >
                              {t('grades.dashboard.validate')}
                            </button>
                            <button
                              className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-bold text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                              disabled={acting}
                              onClick={() => {
                                setActionModal({
                                  type: 'return',
                                  submissionId: row.submissionId!,
                                  label: `${row.subjectCode} — ${row.classroomName ?? row.classroomCode}`,
                                });
                              }}
                              type="button"
                            >
                              {t('grades.dashboard.returnToTeacher')}
                            </button>
                          </>
                        )}
                        {row.submissionId && row.submissionStatus === 'VALIDATED' && (
                          <button
                            className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-700 transition hover:bg-amber-100 disabled:opacity-50"
                            disabled={acting}
                            onClick={() => {
                              setActionModal({
                                type: 'reopen',
                                submissionId: row.submissionId!,
                                label: `${row.subjectCode} — ${row.classroomName ?? row.classroomCode}`,
                              });
                            }}
                            type="button"
                          >
                            {t('grades.dashboard.reopen')}
                          </button>
                        )}
                        {row.submissionStatus === null ||
                        row.submissionStatus === 'RETURNED' ||
                        row.submissionStatus === 'REOPENED' ? (
                          <button
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 transition hover:border-slate-300 hover:text-slate-800"
                            onClick={() => {
                              onNavigateToGradeEntry?.(row.classroomId, row.subjectId);
                            }}
                            type="button"
                          >
                            {t('grades.dashboard.enterGrades')}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Return / Reopen modal ──────────────────────────────────────── */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-black text-slate-900">
              {actionModal.type === 'return'
                ? t('grades.dashboard.returnModalTitle')
                : t('grades.dashboard.reopenModalTitle')}
            </h3>
            <p className="mt-1 text-[13px] text-slate-500">{actionModal.label}</p>
            <textarea
              className="mt-4 w-full rounded-xl border border-slate-200 px-3 py-2 text-[13px] font-bold text-slate-800 outline-none transition focus:border-teal-500 focus:ring-4 focus:ring-teal-600/10"
              disabled={acting}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                actionModal.type === 'return'
                  ? t('grades.dashboard.returnPlaceholder')
                  : t('grades.dashboard.reopenPlaceholder')
              }
              rows={3}
              value={reason}
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-[13px] font-bold text-slate-600 transition hover:bg-slate-50"
                disabled={acting}
                onClick={() => {
                  setActionModal(null);
                  setReason('');
                }}
                type="button"
              >
                {t('common.cancel')}
              </button>
              <button
                className="rounded-xl bg-teal-500 px-4 py-2 text-[13px] font-bold text-white transition hover:bg-teal-400 disabled:opacity-50"
                disabled={acting || reason.trim().length < 3}
                onClick={() => {
                  if (actionModal.type === 'return') {
                    void handleReturn(actionModal.submissionId, reason);
                  } else {
                    void handleReopen(actionModal.submissionId, reason);
                  }
                }}
                type="button"
              >
                {acting
                  ? t('common.loading')
                  : actionModal.type === 'return'
                    ? t('grades.dashboard.confirmReturn')
                    : t('grades.dashboard.confirmReopen')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function isSessionExpired(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code: string }).code === 'INVALID_ACCESS_TOKEN'
  );
}
