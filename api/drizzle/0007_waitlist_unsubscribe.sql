ALTER TABLE `waitlist` ADD `unsubscribe_token` text;--> statement-breakpoint
UPDATE `waitlist` SET `unsubscribe_token` = lower(hex(randomblob(32))) WHERE `unsubscribe_token` IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_unsubscribe_token_unique` ON `waitlist` (`unsubscribe_token`);