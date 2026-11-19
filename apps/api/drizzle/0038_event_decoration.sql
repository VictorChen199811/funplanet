ALTER TABLE "events" ADD COLUMN "avatar_frame_id" text REFERENCES "avatar_frames"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "custom_title_id" text REFERENCES "custom_titles"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "ranking_bar_id" text REFERENCES "ranking_bars"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_one_decoration" CHECK (num_nonnulls("avatar_frame_id", "custom_title_id", "ranking_bar_id") <= 1);
