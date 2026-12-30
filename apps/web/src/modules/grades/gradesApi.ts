import { SIDECAR_CAPABILITY_HEADER } from '@edutrack/shared';
import type {
  AssessmentInstanceView,
  CreateAssessmentInstanceRequest,
  GradeContextQuery,
  GradeContextResponse,
  GetOrCreateSubmissionRequest,
  StudentAssessmentResultRow,
  StudentAssessmentResultView,
  SubmissionDashboardRow,
  SubmissionView,
} from '@edutrack/shared';
import { fetchWithTimeout } from '../../lib/httpClient';
import { createAuthHeaders } from '../auth';
import { GradesApiError } from './gradesErrors';

type Fetcher = typeof fetch;

export interface GradesRequestOptions {
  capabilityToken?: string;
  fetcher?: Fetcher;
}

export interface InstanceResultsResponse {
  roster: { studentId: string; studentCode: string; studentName: string }[];
  results: StudentAssessmentResultView[];
}

// ---- Grade context (roadmap §11.1) ----------------------------------------

export async function fetchGradeContext(
  apiBaseUrl: string,
  query: GradeContextQuery,
  options: GradesRequestOptions = {}
) {
  const params = new URLSearchParams();
  params.set('classroomId', query.classroomId);
  params.set('subjectId', query.subjectId);
  params.set('termId', query.termId);

  const response = await requestJson<GradeContextResponse>(
    apiBaseUrl,
    `/grades/context?${params.toString()}`,
    { method: 'GET', options }
  );

  return response;
}

// ---- Assessment instances (roadmap §11.2) ----------------------------------

export async function listInstanceResults(
  apiBaseUrl: string,
  instanceId: string,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<InstanceResultsResponse>(
    apiBaseUrl,
    `/assessment-instances/${instanceId}/results`,
    { method: 'GET', options }
  );

  return response;
}

export async function saveInstanceResults(
  apiBaseUrl: string,
  instanceId: string,
  results: StudentAssessmentResultRow[],
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ results: StudentAssessmentResultView[] }>(
    apiBaseUrl,
    `/assessment-instances/${instanceId}/results`,
    { method: 'PUT', body: { results }, options }
  );

  return response.results;
}

export async function createInstance(
  apiBaseUrl: string,
  input: CreateAssessmentInstanceRequest,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ instance: AssessmentInstanceView }>(
    apiBaseUrl,
    '/assessment-instances',
    { method: 'POST', body: input, options }
  );

  return response.instance;
}

export async function closeInstance(
  apiBaseUrl: string,
  instanceId: string,
  reason: string | undefined,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ instance: AssessmentInstanceView }>(
    apiBaseUrl,
    `/assessment-instances/${instanceId}/close`,
    { method: 'POST', body: { reason }, options }
  );

  return response.instance;
}

// ---- Submissions (roadmap §11.7) -------------------------------------------

export async function getOrCreateSubmission(
  apiBaseUrl: string,
  input: GetOrCreateSubmissionRequest,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ submission: SubmissionView }>(
    apiBaseUrl,
    '/grades/submissions',
    { method: 'POST', body: input, options }
  );

  return response.submission;
}

export async function submitSubmission(
  apiBaseUrl: string,
  submissionId: string,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ submission: SubmissionView }>(
    apiBaseUrl,
    `/grades/submissions/${submissionId}/submit`,
    { method: 'POST', options }
  );

  return response.submission;
}

// ---- SchoolMaster actions (roadmap §11.8-§11.11) ---------------------------

export async function fetchValidationDashboard(
  apiBaseUrl: string,
  termId: string,
  options: GradesRequestOptions = {}
) {
  const params = new URLSearchParams();
  params.set('termId', termId);
  const response = await requestJson<{ rows: SubmissionDashboardRow[] }>(
    apiBaseUrl,
    `/grades/validation-dashboard?${params.toString()}`,
    { method: 'GET', options }
  );
  return response.rows;
}

export async function returnSubmission(
  apiBaseUrl: string,
  submissionId: string,
  reason: string,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ submission: SubmissionView }>(
    apiBaseUrl,
    `/grades/submissions/${submissionId}/return`,
    { method: 'POST', body: { reason }, options }
  );
  return response.submission;
}

export async function validateSubmission(
  apiBaseUrl: string,
  submissionId: string,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ submission: SubmissionView }>(
    apiBaseUrl,
    `/grades/submissions/${submissionId}/validate`,
    { method: 'POST', options }
  );
  return response.submission;
}

export async function reopenSubmission(
  apiBaseUrl: string,
  submissionId: string,
  reason: string,
  options: GradesRequestOptions = {}
) {
  const response = await requestJson<{ submission: SubmissionView }>(
    apiBaseUrl,
    `/grades/submissions/${submissionId}/reopen`,
    { method: 'POST', body: { reason }, options }
  );
  return response.submission;
}

// ---- Shared request plumbing ------------------------------------------------

async function requestJson<T>(
  apiBaseUrl: string,
  path: string,
  request: {
    method: 'GET' | 'POST' | 'PUT';
    body?: unknown;
    options: GradesRequestOptions;
  }
) {
  const fetcher = request.options.fetcher ?? fetch;
  let response: Response;

  try {
    response = await fetchWithTimeout(fetcher, `${apiBaseUrl}${path}`, {
      method: request.method,
      credentials: 'include',
      headers: {
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...createAuthHeaders(),
        ...createSidecarHeaders(request.options.capabilityToken),
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
  } catch {
    throw new GradesApiError('LOCAL_SERVICE_UNAVAILABLE', 'Local service unavailable.', 0);
  }

  const payload = (await response.json()) as
    { success: true; data: T } | { success: false; error: { code: string; message: string } };

  if (!payload.success) {
    throw new GradesApiError(payload.error.code, payload.error.message, response.status);
  }
  if (!response.ok) {
    throw new GradesApiError('UNKNOWN_ERROR', 'Unknown error.', response.status);
  }

  return payload.data;
}

function createSidecarHeaders(capabilityToken: string | undefined): Record<string, string> {
  if (!capabilityToken) {
    return {};
  }
  return { [SIDECAR_CAPABILITY_HEADER]: capabilityToken };
}
