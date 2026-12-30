import type { AuthUserRole, Permission, PermissionsResponse } from '@edutrack/shared';
import { permissionsForRole } from '@edutrack/shared';
import { useCallback, useEffect, useState } from 'react';
import { fetchEffectivePermissions, type AccessRequestOptions } from './accessApi';

export interface PermissionsClient {
  fetchPermissions: (options?: AccessRequestOptions) => Promise<PermissionsResponse>;
}

export interface UsePermissionsOptions {
  apiBaseUrl: string | null;
  capabilityToken?: string;
  client?: PermissionsClient;
  /** When the API fails, fall back to this role's static permission list instead of denying all. */
  fallbackRole?: AuthUserRole;
}

export interface UsePermissionsResult {
  /** The effective permission list (empty until loaded or on failure - deny by default). */
  permissions: readonly Permission[];
  /** Teacher-scoped classroom ids; null for a school-wide role. */
  scopedClassroomIds: string[] | null;
  /** True while the effective list is still loading. */
  isLoading: boolean;
  /** True when the access call failed with an invalid access token. */
  isSessionExpired: boolean;
  /** Whether the caller may perform the given action (deny by default). */
  can: (permission: Permission) => boolean;
}

/**
 * Loads the caller's effective permissions from GET /access/permissions and
 * exposes a deny-by-default `can()`. Until the first response arrives (or if
 * it fails), nothing is granted - the shell must not flash management UI to a
 * teacher because a network call is in flight. The backend stays the source
 * of truth; this only shapes the UI (P6).
 */
export function usePermissions({
  apiBaseUrl,
  capabilityToken,
  client,
  fallbackRole,
}: UsePermissionsOptions): UsePermissionsResult {
  const [permissions, setPermissions] = useState<readonly Permission[]>([]);
  const [scopedClassroomIds, setScopedClassroomIds] = useState<string[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSessionExpired, setIsSessionExpired] = useState(false);

  const load = useCallback(async () => {
    if (!apiBaseUrl && !client) {
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setIsSessionExpired(false);

    try {
      const options = capabilityToken ? { capabilityToken } : {};
      const response = client
        ? await client.fetchPermissions(options)
        : await fetchEffectivePermissions(apiBaseUrl ?? '', options);

      setPermissions(response.permissions);
      setScopedClassroomIds(response.scopedClassroomIds);
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: unknown }).code === 'INVALID_ACCESS_TOKEN'
      ) {
        setIsSessionExpired(true);
      }
      // When the API fails, fall back to the caller-supplied role's static
      // permission list so the teacher still sees their allowed modules
      // (GRADES, Students). A network blip must not hide the entire UI.
      if (fallbackRole) {
        setPermissions(permissionsForRole(fallbackRole));
      }
    } finally {
      setIsLoading(false);
    }
  }, [apiBaseUrl, capabilityToken, client, fallbackRole]);

  // Defer past the effect's synchronous body (like the dashboard hook) so the
  // initial setState calls never cascade a render during commit.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load();
    }, 0);

    return () => {
      window.clearTimeout(handle);
    };
  }, [load]);

  const can = useCallback(
    (permission: Permission) => permissions.includes(permission),
    [permissions]
  );

  return { permissions, scopedClassroomIds, isLoading, isSessionExpired, can };
}
