-- Fix teacherCanCreateInstances for existing SINGLE required assessment types.
-- When Composition was originally created from the template, it had
-- teacher_can_create_instances = false. This prevented teachers from creating
-- the Composition instance during grade entry, even though it is required.
-- Update all existing SINGLE required types to allow teacher creation.
--
-- Rollback rationale: Reversible UPDATE; no schema change.

UPDATE `assessment_type_definition`
SET `teacher_can_create_instances` = 1
WHERE `occurrence_mode` = 'SINGLE'
  AND `required` = 1
  AND `teacher_can_create_instances` = 0
  AND `deleted_at` IS NULL;
