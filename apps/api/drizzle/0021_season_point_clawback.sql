ALTER TABLE "season_point_adjustments" ADD COLUMN "event_id" integer;
--> statement-breakpoint
ALTER TABLE "season_point_adjustments" ADD CONSTRAINT "season_point_adjustments_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "season_point_adj_event_idx" ON "season_point_adjustments" USING btree ("event_id");
