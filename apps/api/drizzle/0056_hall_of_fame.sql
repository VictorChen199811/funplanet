-- 名人堂：後台建立的紀念照片與前三名，分個人與戰隊兩類
CREATE TABLE "hall_of_fame_frames" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"static_path" text,
	"animated_path" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hall_of_fame_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"background_path" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hall_of_fame_settings_single" CHECK ("id" = 1)
);
--> statement-breakpoint
CREATE TABLE "hall_of_fame_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"achieved_on" date NOT NULL,
	"event_id" integer REFERENCES "events"("id") ON DELETE SET NULL,
	"season_id" integer REFERENCES "seasons"("id") ON DELETE SET NULL,
	"photo_path" text,
	"placement_photos" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"frame_id" text,
	"description" text DEFAULT '' NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hall_of_fame_entries_category" CHECK ("category" in ('individual', 'team')),
	CONSTRAINT "hall_of_fame_entries_kind" CHECK ("kind" in ('major_event', 'season_champion', 'other'))
);
--> statement-breakpoint
CREATE INDEX "hall_of_fame_entries_list_idx" ON "hall_of_fame_entries" ("category", "achieved_on");
--> statement-breakpoint
CREATE TABLE "hall_of_fame_placings" (
	"id" serial PRIMARY KEY NOT NULL,
	"entry_id" integer NOT NULL REFERENCES "hall_of_fame_entries"("id") ON DELETE CASCADE,
	"placement" integer NOT NULL,
	"position" integer NOT NULL,
	"team_id" integer REFERENCES "teams"("id") ON DELETE SET NULL,
	"team_name" text,
	CONSTRAINT "hall_of_fame_placings_placement" CHECK ("placement" between 1 and 3)
);
--> statement-breakpoint
CREATE INDEX "hall_of_fame_placings_entry_idx" ON "hall_of_fame_placings" ("entry_id", "position");
--> statement-breakpoint
CREATE TABLE "hall_of_fame_people" (
	"id" serial PRIMARY KEY NOT NULL,
	"placing_id" integer NOT NULL REFERENCES "hall_of_fame_placings"("id") ON DELETE CASCADE,
	"position" integer NOT NULL,
	"user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "hall_of_fame_people_placing_idx" ON "hall_of_fame_people" ("placing_id", "position");
--> statement-breakpoint
CREATE INDEX "hall_of_fame_people_user_idx" ON "hall_of_fame_people" ("user_id");
