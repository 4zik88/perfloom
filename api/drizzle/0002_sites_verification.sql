DROP INDEX `sites_site_url_unique`;--> statement-breakpoint
ALTER TABLE `sites` ADD `verification` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `sites_key_hash_unique` ON `sites` (`key_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `sites_verified_url_unique` ON `sites` (`site_url`) WHERE "sites"."local_mode" = 0;