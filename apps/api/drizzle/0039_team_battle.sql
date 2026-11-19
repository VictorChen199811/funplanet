CREATE TABLE "event_squads" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL REFERENCES "events"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"anchor_entry_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "event_squads_event_idx" ON "event_squads" ("event_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "event_squads_event_name_idx" ON "event_squads" ("event_id", "name");
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "squad_id" integer REFERENCES "event_squads"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "scores" ADD COLUMN "member_entry_id" integer REFERENCES "entries"("id");
