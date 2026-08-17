import { permissionsForRole, type Permission } from '@edutrack/shared';

/**
 * Pure role-permission decisions (roadmap §8.1). Single source of truth for
 * "may this role do this action at all" - shared by the API guard, UI
 * previews and tests. Deny by default: unknown roles and unknown permissions
 * are false.
 *
 * Concrete scoping (which class / which subject) is a service-layer concern:
 * this module never touches the database.
 */

/** Whether `role` may perform `permission`. */
export function can(role: string, permission: Permission): boolean {
  return permissionsForRole(role).includes(permission);
}

/** The effective permissions for `role` (empty for unknown roles). */
export function effectivePermissions(role: string): readonly Permission[] {
  return permissionsForRole(role);
}
