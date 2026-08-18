-- Phase 5.7 (roadmap §11.7): teacher submission lifecycle.
--   grade_submission   one submission per term x class-subject (DRAFT ->
--                      SUBMITTED in this phase; VALIDATED/RETURNED/REOPENED
--                      are reserved for the Phase 5.8-5.10 validation flow).
-- The assigned teacher is snapshotted at creation so an assignment change
-- never silently re-points an in-flight submission. Actor columns use
-- composite tenant FKs so cross-school audit rows are impossible.
--
-- Rollback rationale: Irreversible. Dropping the table would remove
-- submission history (status, actors, timestamps) which is audit data.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `grade_submission` (
	`id` text PRIMARY KEY NOT NULL,
	`school_id` text NOT NULL,
	`term_id` text NOT NULL,
	`class_subject_id` text NOT NULL,
	`teacher_id` text,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`submitted_at` text,
	`submitted_by` text,
	`validated_at` text,
	`validated_by` text,
	`returned_at` text,
	`returned_by` text,
	`return_reason` text,
	`reopened_at` text,
	`reopened_by` text,
	`reopen_reason` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`record_version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	CONSTRAINT `grade_submission_status_check` CHECK(`status` in ('DRAFT', 'SUBMITTED', 'VALIDATED', 'RETURNED', 'REOPENED')),
	FOREIGN KEY (`school_id`) REFERENCES `school`(`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`term_id`) REFERENCES `term`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`class_subject_id`) REFERENCES `class_subject`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`teacher_id`) REFERENCES `teacher`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`submitted_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`validated_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`returned_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict,
	FOREIGN KEY (`school_id`,`reopened_by`) REFERENCES `user`(`school_id`,`id`) ON UPDATE cascade ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX `grade_submission_school_id_idx` ON `grade_submission` (`school_id`);--> statement-breakpoint
CREATE INDEX `grade_submission_term_id_idx` ON `grade_submission` (`term_id`);--> statement-breakpoint
CREATE INDEX `grade_submission_class_subject_id_idx` ON `grade_submission` (`class_subject_id`);--> statement-breakpoint
CREATE INDEX `grade_submission_teacher_id_idx` ON `grade_submission` (`teacher_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `grade_submission_school_id_id_unique` ON `grade_submission` (`school_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `grade_submission_school_term_class_subject_unique` ON `grade_submission` (`school_id`,`term_id`,`class_subject_id`) WHERE `deleted_at` is null;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_key_check;
