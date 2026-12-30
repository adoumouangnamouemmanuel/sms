import type { FastifyInstance } from 'fastify';
import type { AuthService } from '../auth/index.js';
import type { AssessmentInstancesService } from './assessment-instances.service.js';
import type { GradeContextService } from './grade-context.service.js';
import { GradesController } from './grades.controller.js';
import type { StudentResultsService } from './student-results.service.js';
import type { SubmissionsService } from './submissions.service.js';

export interface RegisterGradesRoutesOptions {
  authService: AuthService;
  gradeContextService: GradeContextService;
  assessmentInstancesService: AssessmentInstancesService;
  studentResultsService: StudentResultsService;
  submissionsService: SubmissionsService;
}

/**
 * Registers the Phase 5 grade routes (roadmap §11.1-§11.3, §11.7):
 * deterministic grade context, assessment-instance lifecycle, student
 * assessment results with optimistic concurrency, and the DRAFT -> SUBMITTED
 * submission lifecycle with a backend completeness re-check.
 */
export function registerGradesRoutes(
  server: FastifyInstance,
  options: RegisterGradesRoutesOptions
) {
  const controller = new GradesController(
    options.authService,
    options.gradeContextService,
    options.assessmentInstancesService,
    options.studentResultsService,
    options.submissionsService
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

  // Submissions (roadmap §11.7)
  server.post('/grades/submissions', controller.getOrCreateSubmission);
  server.get('/grades/submissions/:submissionId', controller.getSubmission);
  server.post('/grades/submissions/:submissionId/submit', controller.submitSubmission);

  // SchoolMaster actions (roadmap §11.8-§11.11)
  server.get('/grades/validation-dashboard', controller.getValidationDashboard);
  server.post('/grades/submissions/:submissionId/return', controller.returnSubmission);
  server.post('/grades/submissions/:submissionId/validate', controller.validateSubmission);
  server.post('/grades/submissions/:submissionId/reopen', controller.reopenSubmission);
}
