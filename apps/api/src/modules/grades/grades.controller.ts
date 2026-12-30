import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  closeAssessmentInstanceRequestSchema,
  createAssessmentInstanceRequestSchema,
  getOrCreateSubmissionRequestSchema,
  gradeContextQuerySchema,
  listAssessmentInstancesQuerySchema,
  reopenSubmissionRequestSchema,
  returnSubmissionRequestSchema,
  saveAssessmentResultsRequestSchema,
} from '@edutrack/shared';
import { AuthServiceError, parseAuthorizationHeader, type AuthService } from '../auth/index.js';
import { readHeader } from '../auth/auth.cookies.js';
import type { RequestAuditContext } from '../auth/auth.types.js';
import { GradesServiceError } from './grades.errors.js';
import type { AssessmentInstancesService } from './assessment-instances.service.js';
import type { GradeContextService } from './grade-context.service.js';
import type { StudentResultsService } from './student-results.service.js';
import type { SubmissionsService } from './submissions.service.js';

/** Handles grades HTTP validation, auth, and response envelopes (Phase 5.1). */
export class GradesController {
  constructor(
    private readonly authService: AuthService,
    private readonly gradeContextService: GradeContextService,
    private readonly assessmentInstancesService: AssessmentInstancesService,
    private readonly studentResultsService: StudentResultsService,
    private readonly submissionsService: SubmissionsService
  ) {}

  /** Phase 4 gate 10.6: the deterministic grade-entry context. */
  readonly getGradeContext = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedQuery = gradeContextQuerySchema.safeParse(request.query);

    if (!parsedQuery.success) {
      return sendValidationError(reply, parsedQuery.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: this.gradeContextService.getContext(actor, parsedQuery.data),
        message: 'Contexte de saisie des notes chargé.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly listInstances = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedQuery = listAssessmentInstancesQuerySchema.safeParse(request.query);

    if (!parsedQuery.success) {
      return sendValidationError(reply, parsedQuery.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          instances: this.assessmentInstancesService.list(actor, parsedQuery.data),
        },
        message: 'Évaluations chargées.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly createInstance = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = createAssessmentInstanceRequestSchema.safeParse(request.body);

    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          instance: this.assessmentInstancesService.create(
            actor,
            parsedBody.data,
            getRequestAuditContext(request)
          ),
        },
        message: 'Évaluation créée.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly closeInstance = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = closeAssessmentInstanceRequestSchema.safeParse(request.body);

    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          instance: this.assessmentInstancesService.close(
            actor,
            readParam(request, 'instanceId'),
            parsedBody.data,
            getRequestAuditContext(request)
          ),
        },
        message: 'Évaluation clôturée.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly listResults = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: this.studentResultsService.list(actor, readParam(request, 'instanceId')),
        message: 'Résultats chargés.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly getOrCreateSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = getOrCreateSubmissionRequestSchema.safeParse(request.body);

    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.getOrCreate(
            actor,
            parsedBody.data,
            getRequestAuditContext(request)
          ),
        },
        message: 'Soumission prête pour la saisie.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly getSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.get(actor, readParam(request, 'submissionId')),
        },
        message: 'Soumission chargée.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly submitSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.submit(
            actor,
            readParam(request, 'submissionId'),
            getRequestAuditContext(request)
          ),
        },
        message: 'Notes soumises pour validation.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly getValidationDashboard = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);
      const query = request.query as Record<string, string | undefined>;
      const termId = query.termId;
      if (!termId) {
        return reply.code(400).send({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Le paramètre termId est requis.' },
        });
      }
      return await reply.send({
        success: true,
        data: { rows: this.submissionsService.listForSchoolMaster(actor, termId) },
        message: 'Tableau de bord de validation chargé.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly returnSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = returnSubmissionRequestSchema.safeParse(request.body);
    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }
    try {
      const actor = await this.authenticateRequest(request);
      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.returnSubmission(
            actor,
            readParam(request, 'submissionId'),
            parsedBody.data.reason,
            getRequestAuditContext(request)
          ),
        },
        message: 'Notes retournées à l\u2019enseignant.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly validateSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const actor = await this.authenticateRequest(request);
      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.validateSubmission(
            actor,
            readParam(request, 'submissionId'),
            getRequestAuditContext(request)
          ),
        },
        message: 'Notes validées avec succès.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly reopenSubmission = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = reopenSubmissionRequestSchema.safeParse(request.body);
    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }
    try {
      const actor = await this.authenticateRequest(request);
      return await reply.send({
        success: true,
        data: {
          submission: this.submissionsService.reopenSubmission(
            actor,
            readParam(request, 'submissionId'),
            parsedBody.data.reason,
            getRequestAuditContext(request)
          ),
        },
        message: 'Soumission rouverte pour modification.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  readonly saveResults = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = saveAssessmentResultsRequestSchema.safeParse(request.body);

    if (!parsedBody.success) {
      return sendValidationError(reply, parsedBody.error);
    }

    try {
      const actor = await this.authenticateRequest(request);

      return await reply.send({
        success: true,
        data: {
          results: this.studentResultsService.save(
            actor,
            readParam(request, 'instanceId'),
            parsedBody.data,
            getRequestAuditContext(request)
          ),
        },
        message: 'Résultats enregistrés.',
      });
    } catch (error) {
      return sendGradesError(reply, error);
    }
  };

  private async authenticateRequest(request: FastifyRequest) {
    return this.authService.verifyAccessToken(
      parseAuthorizationHeader(readHeader(request.headers.authorization))
    );
  }
}

function sendGradesError(reply: FastifyReply, error: unknown) {
  const publicError =
    error instanceof GradesServiceError || error instanceof AuthServiceError
      ? error
      : new GradesServiceError('GRADES_FAILED', 500, 'La gestion des notes a échoué.');

  return reply.code(publicError.statusCode).send({
    success: false,
    error: {
      code: publicError.code,
      message: publicError.publicMessage,
    },
  });
}

function sendValidationError(reply: FastifyReply, error: { issues: ValidationIssue[] }) {
  const fields: Record<string, string> = {};

  for (const issue of error.issues) {
    const path = issue.path.map(String).join('.');

    if (path) {
      fields[path] = issue.message;
    }
  }

  return reply.code(400).send({
    success: false,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Les données envoyées sont invalides.',
      fields,
    },
  });
}

function readParam(request: FastifyRequest, name: string) {
  const params = request.params as Record<string, string | undefined>;
  const value = params[name];

  if (!value) {
    throw new GradesServiceError('GRADES_FAILED', 400, 'Paramètre manquant.');
  }

  return value;
}

function getRequestAuditContext(request: FastifyRequest): RequestAuditContext {
  return {
    correlationId: request.id,
    userAgent: readHeader(request.headers['user-agent']),
  };
}

interface ValidationIssue {
  path: PropertyKey[];
  message: string;
}
