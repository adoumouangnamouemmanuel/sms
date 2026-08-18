import { createTeacherRepository, createTenantContext, type EduTrackDatabase } from '@edutrack/db';
import { can, effectivePermissions } from '@edutrack/domain';
import type { Permission, PermissionsResponse } from '@edutrack/shared';
import type { AuthenticatedUser } from '../auth/index.js';
import { accessForbidden } from './access.errors.js';

/**
 * Central authorization guard (Phase 5.2, issue #21). Every service calls
 * `assert(actor, permission)` instead of hand-rolled role checks; the matrix
 * lives in shared/domain (P3). Scope resolution stays at the service layer.
 */
export class PermissionService {
  constructor(private readonly db: EduTrackDatabase) {}

  /** Throws a 403 FORBIDDEN unless the actor's role may perform the permission. */
  assert(actor: AuthenticatedUser, permission: Permission): void {
    if (!can(actor.role, permission)) {
      throw accessForbidden();
    }
  }

  /** The caller's effective permissions plus teacher-scoped classrooms. */
  listEffective(actor: AuthenticatedUser): PermissionsResponse {
    const tenant = createTenantContext(actor.schoolId);
    const role = actor.role;
    const permissions = effectivePermissions(role);

    if (role !== 'TEACHER') {
      return { role, permissions: [...permissions], scopedClassroomIds: null };
    }

    const teacherRepository = createTeacherRepository(this.db, tenant);
    const teacherRecord = teacherRepository.findByUserId(actor.id);
    const teacherWithClassrooms = teacherRecord
      ? teacherRepository.findByIdWithClassrooms(teacherRecord.id)
      : undefined;
    const scopedClassroomIds =
      teacherWithClassrooms?.assignedClassrooms.map((classroom) => classroom.id) ?? [];

    return { role, permissions: [...permissions], scopedClassroomIds };
  }
}
