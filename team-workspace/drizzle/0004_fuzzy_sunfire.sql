CREATE TABLE `owner_recovery` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`updated` integer NOT NULL
);
