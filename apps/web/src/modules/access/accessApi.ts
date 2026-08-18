import { SIDECAR_CAPABILITY_HEADER, type PermissionsResponse } from '@edutrack/shared';
import { fetchWithTimeout } from '../../lib/httpClient';
import { createAuthHeaders } from '../auth';

export interface AccessRequestOptions {
  capabilityToken?: string;
  fetcher?: typeof fetch;
}

/**
 * Loads the caller's effective permissions (Phase 5.2, issue #21).
 * The backend remains authoritative: this read is a UI convenience - every
 * action is still enforced by PermissionService.assert on the API side.
 */
export async function fetchEffectivePermissions(
  apiBaseUrl: string,
  options: AccessRequestOptions = {}
): Promise<PermissionsResponse> {
  const fetcher = options.fetcher ?? fetch;
  const response = await fetchWithTimeout(fetcher, `${apiBaseUrl}/access/permissions`, {
    headers: {
      ...createAuthHeaders(),
      ...(options.capabilityToken ? { [SIDECAR_CAPABILITY_HEADER]: options.capabilityToken } : {}),
    },
  });

  if (!response.ok) {
    let errorCode = 'ACCESS_FAILED';
    try {
      const body = (await response.json()) as {
        error?: { code?: string };
      };
      errorCode = body.error?.code ?? errorCode;
    } catch {
      // Non-JSON body: keep the generic code.
    }

    const error = new Error(
      `GET /access/permissions failed (${String(response.status)})`
    ) as Error & {
      code?: string;
      status?: number;
    };
    error.code = errorCode;
    error.status = response.status;
    throw error;
  }

  const body = (await response.json()) as { data: PermissionsResponse };
  return body.data;
}
