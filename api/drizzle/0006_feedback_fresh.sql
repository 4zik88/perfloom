CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`audit_id` text NOT NULL,
	`recommendation_id` text NOT NULL,
	`vote` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`audit_id`) REFERENCES `audits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_audit_recommendation_unique` ON `feedback` (`audit_id`,`recommendation_id`);--> statement-breakpoint
ALTER TABLE `audits` ADD `fresh` integer DEFAULT false NOT NULL;