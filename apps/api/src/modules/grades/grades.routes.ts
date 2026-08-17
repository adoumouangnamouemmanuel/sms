import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth/index.js';
import type { AssessmentInstancesService } from './assessment-instances.service.js';
import type { GradeContextService } from './grade-context.service.js';
import { GradesController } from './grades.controller.js';
import type { StudentResultsService } from './student-results.service.js';

export interface RegisterGradesRoutesOptions {
  authService: AuthService;
  gradeContextService: GradeContextService;
  assessmentInstancesService: AssessmentInstancesService;
  studentResultsService: StudentResultsService;
}

/**
 * Registers the Phase 5.1 grade routes (roadmap §11.1-§11.3):
 * deterministic grade context, assessment-instance lifecycle, and
 * student assessment results with optimistic concurrency.
 */
export function registerGradesRoutes(
  server: FastifyInstance,
  options: RegisterGradesRoutesOptions
) {
  const controller = new GradesController(
    options.authService,
    options.gradeContextService,
    options.assessmentInstancesService,
    options.studentResultsService
  );

  // Grade context (Phase 4 gate 10.6 bridge)
  server.get('/grades/context', controller.getGradeContext);

  // Assessment instances (roadmap §11.2)
  server.get('/assessment-instances', controller.listInstances);
  server.post('/assessment-instances', controller.createInstance);
  server.post('/assessment-instances/:instanceId/close', controller.closeInstance);

  // Student results (roadmap §11.3)
  server.get('/assessment-instances/:instanceId/results', controller.listResults);
  server.put('/assessment-instances/:instanceId/results', controller.saveResults);
}
