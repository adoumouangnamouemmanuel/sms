import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthServiceError, parseAuthorizationHeader, type AuthService } from '../auth/index.js';
import { readHeader } from '../auth/auth.cookies.js';
import { AccessServiceError } from './access.errors.js';
import type { PermissionService } from './permissions.service.js';

/** Handles access HTTP auth and response envelopes. */
export class AccessController {
  constructor(
    private readonly authService: AuthService,
    private readonly permissionService: PermissionService
  ) {}

  readonly listPermissions = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: this.permissionService.listEffective(actor),
        message: 'Permissions chargées.',
      });
    } catch (error) {
      return sendAccessError(reply, error);
    }
  };

  private async authenticateRequest(request: FastifyRequest) {
    return this.authService.verifyAccessToken(
      parseAuthorizationHeader(readHeader(request.headers.authorization))
    );
  }
}

function sendAccessError(reply: FastifyReply, error: unknown) {
  const publicError =
    error instanceof AccessServiceError || error instanceof AuthServiceError
      ? error
      : new AccessServiceError('ACCESS_FAILED', 500, 'La gestion des accès a échoué.');

  return reply.code(publicError.statusCode).send({
    success: false,
    error: {
      code: publicError.code,
      message: publicError.publicMessage,
    },
  });
}
