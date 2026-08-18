import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth/index.js';
import { AccessController } from './access.controller.js';
import type { PermissionService } from './permissions.service.js';

export interface RegisterAccessRoutesOptions {
  authService: AuthService;
  permissionService: PermissionService;
}

/** Registers the Phase 5.2 access routes. */
export function registerAccessRoutes(
  server: FastifyInstance,
  options: RegisterAccessRoutesOptions
) {
  const controller = new AccessController(options.authService, options.permissionService);

  server.get('/access/permissions', controller.listPermissions);
}
