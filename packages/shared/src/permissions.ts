import { z } from 'zod';
import { AUTH_USER_ROLES, type AuthUserRole } from './auth.js';

/**
 * Phase 5.2 - access and permissions (issue #21).
 * The typed Version 1 permission catalog and role-to-permission matrix.
 *
 * Source of truth: sms.md §4 (actors and permissions) and the archived design
 * §11 permissions matrix. Every service guard, UI visibility rule and test
 * reads from here - never hand-rolled role strings (AGENTS.md §16).
 */

// ---------------------------------------------------------------------------
// Permission catalog
// ---------------------------------------------------------------------------

/**
 * Every Version 1 action. Names are `module.action` dotted identifiers.
 * The `grades.*` group is reserved now and consumed by the 5.3/5.4 workflows.
 */
export const PERMISSIONS = [
  // Setup wizard (school configuration)
  'setup.read',
  'setup.write',

  // Authentication and accounts
  'auth.password.change',
  'auth.users.manage',

  // People
  'students.read',
  'students.manage',
  'guardians.read',
  'guardians.manage',
  'teachers.read',
  'teachers.manage',
  'teachers.logins.manage',

  // Classes, curriculum and enrolment
  'classes.subjects.read',
  'classes.subjects.manage',
  'classes.classrooms.read',
  'classes.classrooms.manage',
  'classes.assignments.manage',
  'classes.enrolments.manage',
  'classes.register.export',
  'classes.curriculum.copy',

  // Grades (reserved for 5.3/5.4)
  'grades.transcripts.initialize',
  'grades.transcripts.reopen',
  'grades.submissions.ensure',
  'grades.entry',
  'grades.submission.submit',
  'grades.submission.return',
  'grades.submission.validate',
  'grades.submission.reopen',
  'grades.progress.read',

  // Import, audit, settings, dashboard
  'imports.execute',
  'audit.read',
  'settings.read',
  'settings.manage',
  'dashboard.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Whether a string is a valid catalog permission (typed narrowing). */
export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Role-to-permission matrix
// ---------------------------------------------------------------------------

/**
 * Version 1 matrix (sms.md §4, archived §11):
 * - SCHOOL_MASTER holds every Version 1 permission.
 * - TEACHER holds only its own-account, own-class and assigned-subject actions;
 *   scoping to the concrete class/subject is resolved at the service layer
 *   (P4) - the matrix answers "may this role do this action at all".
 */
export const ROLE_PERMISSIONS: Readonly<Record<AuthUserRole, readonly Permission[]>> = {
  SCHOOL_MASTER: [...PERMISSIONS],
  TEACHER: [
    // The main app shell needs the school profile, terms and enabled modules
    // to render for every authenticated user - reading setup state is safe.
    // Writing it (`setup.write`) stays SchoolMaster-only.
    'setup.read',
    'auth.password.change',
    'dashboard.read',
    // students.read is intentionally excluded: the StudentsService blocks
    // teachers with assertSchoolMaster. A teacher sees students only through
    // the grade-entry roster (their assigned classes). If a scoped student
    // list is needed later, implement a teacher-specific endpoint first.
    'grades.submissions.ensure',
    'grades.entry',
    'grades.submission.submit',
  ],
};

/** Effective permissions for a role (empty for unknown roles - deny by default). */
export function permissionsForRole(role: string): readonly Permission[] {
  // The lookup is typed over AuthUserRole; cast to a partial view so unknown
  // strings (or a future role) resolve to the deny-by-default empty list.
  return (
    (ROLE_PERMISSIONS as Readonly<Record<string, readonly Permission[] | undefined>>)[role] ?? []
  );
}

// ---------------------------------------------------------------------------
// Transport schemas
// ---------------------------------------------------------------------------

/** The caller's effective permissions plus teacher-scoped classroom ids. */
export const permissionsResponseSchema = z.object({
  role: z.enum(AUTH_USER_ROLES),
  permissions: z.array(z.enum(PERMISSIONS)),
  /**
   * For a Teacher: the classroom ids of their assigned class-subjects (bounded,
   * tenant-scoped). Null for a SchoolMaster (school-wide access).
   */
  scopedClassroomIds: z.array(z.uuid()).max(200).nullable(),
});

export type PermissionsResponse = z.infer<typeof permissionsResponseSchema>;
