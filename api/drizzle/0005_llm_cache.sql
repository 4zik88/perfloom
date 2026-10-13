CREATE TABLE `llm_cache` (
	`fingerprint` text PRIMARY KEY NOT NULL,
	`result_json` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`kb_version` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `audits` ADD `fingerprint` text;--> statement-breakpoint
ALTER TABLE `audits` ADD `source` text;--> statement-breakpoint
ALTER TABLE `audits` ADD `provider` text;--> statement-breakpoint
ALTER TABLE `audits` ADD `model` text;--> statement-breakpoint
ALTER TABLE `audits` ADD `tokens_in` integer;--> statement-breakpoint
ALTER TABLE `audits` ADD `tokens_out` integer;