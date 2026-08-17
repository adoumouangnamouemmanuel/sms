-- Phase 5.1 (roadmap §11.0-§11.3): neutral assessment model rebuilt on the
-- Phase 3 grading-policy configuration.
--   assessment_instance          one administered assessment per class-subject
--                                + term + assessment type (Devoir 1, Composition...)
--   student_assessment_result    one student result per instance; only GRADED
--                                carries a value (zero is a valid grade and
--                                never means missing - AGENTS.md §9.1)
-- Also registers the GRADES module: SQLite cannot alter a CHECK constraint in
-- place, so school_module_config is rebuilt with 'GRADES' accepted, preserving
-- all rows and indexes, then every school that lacks the row gets it enabled
-- (grade entry must be possible for already-setup schools once a published
-- grading policy covers the scope).
--
-- Rollback rationale: Irreversible. Dropping these tables would remove
-- assessment history, violating data-retention rules. The previous migration
-- (0020) is likewise irreversible, so rolling back past this point would
-- strand schools on a half-applied grading model.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_school_module_config` (
	`id` text PRIMARY KEY NOT NULL,
	`school_id` text NOT NULL,
	`module_name` text NOT NULL,
	`is_enabled` integer DEFAULT false NOT NULL,
	`config_json` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`record_version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	CONSTRAINT `school_module_config_module_name_check` CHECK(`module_name` in ('SCHOOL_SETUP', 'ACADEMIC_STRUCTURE', 'STUDENTS', 'TEACHERS', 'CLASSES', 'CONFIGURATION', 'GRADES')),
	FOREIGN KEY (`school_id`) REFERENCES `school`(`id`) ON UPDATE cascade ON DELETE restrict
);--> statement-breakpoint
INSERT INTO `__new_school_module_config` (
	`id`,
	`school_id`,
	`module_name`,
	`is_enabled`,
	`config_json`,
	`created_at`,
	`updated_at`,
	`record_version`,
	`deleted_at`
)
SELECT
	`id`,
	`school_id`,
	`module_name`,
	`is_enabled`,
	`config_json`,
	`created_at`,
	`updated_at`,
	`record_version`,
	`deleted_at`
FROM `school_module_config`;--> statement-breakpoint
DROP TABLE `school_module_config`;--> statement-breakpoint
ALTER TABLE `__new_school_module_config` RENAME TO `school_module_config`;--> statement-breakpoint
CREATE INDEX `school_module_config_school_id_idx` ON `school_module_config` (`school_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `school_module_config_school_module_unique` ON `school_module_config` (`school_id`,`module_name`);--> statement-breakpoint
CREATE TABLE `assessment_instance` (
	`id` text PRIMARY KEY NOT NULL,
	`school_id` text NOT NULL,
	`class_subject_id` text NOT NULL,
	`term_id` text NOT NULL,
	`assessment_type_definition_id` text NOT NULL,
	`grading_policy_id` text NOT NULL,
	`instance_number` integer NOT NULL,
	`label` text NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`created_by` text,
	`closed_by` text,
	`closed_at` text,
	`close_reason` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`record_version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	CONSTRAINT `assessment_instance_status_check` CHECK(`status` in ('OPEN', 'CLOSED')),
	CONSTRAINT `assessment_instance_number_check` CHECK(`instance_number` >= 1),
	FOREIGN KEY (`school_id`) REFERENCES `school`(`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`class_subject_id`) REFERENCES `class_subject`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`term_id`) REFERENCES `term`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`assessment_type_definition_id`) REFERENCES `assessment_type_definition`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`grading_policy_id`) REFERENCES `grading_policy`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`created_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX `term_school_id_id_unique` ON `term` (`school_id`,`id`);--> statement-breakpoint
CREATE INDEX `assessment_instance_school_id_idx` ON `assessment_instance` (`school_id`);--> statement-breakpoint
CREATE INDEX `assessment_instance_class_subject_id_idx` ON `assessment_instance` (`class_subject_id`);--> statement-breakpoint
CREATE INDEX `assessment_instance_term_id_idx` ON `assessment_instance` (`term_id`);--> statement-breakpoint
CREATE INDEX `assessment_instance_assessment_type_definition_id_idx` ON `assessment_instance` (`assessment_type_definition_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `assessment_instance_school_id_id_unique` ON `assessment_instance` (`school_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `assessment_instance_type_number_unique` ON `assessment_instance` (`school_id`,`class_subject_id`,`term_id`,`assessment_type_definition_id`,`instance_number`) WHERE `deleted_at` is null;--> statement-breakpoint
CREATE TABLE `student_assessment_result` (
	`id` text PRIMARY KEY NOT NULL,
	`school_id` text NOT NULL,
	`assessment_instance_id` text NOT NULL,
	`student_id` text NOT NULL,
	`state` text DEFAULT 'MISSING' NOT NULL,
	`result_hundredths` integer,
	`entered_by` text,
	`entered_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`record_version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	CONSTRAINT `student_assessment_result_state_check` CHECK(`state` in ('GRADED', 'MISSING', 'ABSENT', 'EXCUSED', 'NOT_APPLICABLE')),
	CONSTRAINT `student_assessment_result_hundredths_check` CHECK(`result_hundredths` is null OR (`result_hundredths` >= 0 AND `result_hundredths` <= 2000)),
	CONSTRAINT `student_assessment_result_state_value_check` CHECK((`state` = 'GRADED' AND `result_hundredths` IS NOT NULL) OR (`state` <> 'GRADED' AND `result_hundredths` IS NULL)),
	FOREIGN KEY (`school_id`) REFERENCES `school`(`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`assessment_instance_id`) REFERENCES `assessment_instance`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`student_id`) REFERENCES `student`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`entered_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX `student_assessment_result_school_id_idx` ON `student_assessment_result` (`school_id`);--> statement-breakpoint
CREATE INDEX `student_assessment_result_assessment_instance_id_idx` ON `student_assessment_result` (`assessment_instance_id`);--> statement-breakpoint
CREATE INDEX `student_assessment_result_student_id_idx` ON `student_assessment_result` (`student_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `student_assessment_result_school_id_id_unique` ON `student_assessment_result` (`school_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `student_assessment_result_instance_student_unique` ON `student_assessment_result` (`school_id`,`assessment_instance_id`,`student_id`) WHERE `deleted_at` is null;--> statement-breakpoint
INSERT INTO `school_module_config` (
	`id`,
	`school_id`,
	`module_name`,
	`is_enabled`,
	`config_json`,
	`created_at`,
	`updated_at`,
	`record_version`
)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
	`id`,
	'GRADES',
	true,
	'{}',
	CURRENT_TIMESTAMP,
	CURRENT_TIMESTAMP,
	1
FROM `school`
WHERE NOT EXISTS (
	SELECT 1
	FROM `school_module_config`
	WHERE `school_module_config`.`school_id` = `school`.`id`
		AND `school_module_config`.`module_name` = 'GRADES'
);--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_key_check;