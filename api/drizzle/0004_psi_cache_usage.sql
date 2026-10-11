CREATE TABLE `provider_usage` (
	`provider` text NOT NULL,
	`day` text NOT NULL,
	`minute_bucket` text NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`provider`, `day`, `minute_bucket`)
);
--> statement-breakpoint
CREATE TABLE `psi_cache` (
	`url_hash` text NOT NULL,
	`strategy` text NOT NULL,
	`metrics_json` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`url_hash`, `strategy`)
);
