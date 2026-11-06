CREATE TABLE "season_point_adjustments" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"team_id" integer,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "season_point_adjustments" ADD CONSTRAINT "season_point_adjustments_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "season_point_adjustments" ADD CONSTRAINT "season_point_adjustments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "season_point_adjustments" ADD CONSTRAINT "season_point_adjustments_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "season_point_adjustments" ADD CONSTRAINT "season_point_adjustments_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_staff_id_staff_accounts_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "season_point_adj_season_idx" ON "season_point_adjustments" USING btree ("season_id");
--> statement-breakpoint
CREATE INDEX "season_point_adj_user_idx" ON "season_point_adjustments" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");
--> statement-breakpoint
UPDATE seasons SET points_rule = jsonb_build_object(
  'bands', jsonb_build_array(
    jsonb_build_object('maxParticipants', GREATEST((points_rule->>'smallEventThreshold')::int - 1, 1), 'table', points_rule->'smallTable'),
    jsonb_build_object('maxParticipants', null, 'table', points_rule->'table')
  )
)
WHERE points_rule ? 'table' AND NOT (points_rule ? 'bands');
--> statement-breakpoint
UPDATE seasons SET points_rule = '{"bands":[{"maxParticipants":20,"table":[3,1]},{"maxParticipants":40,"table":[5,3,2]},{"maxParticipants":null,"table":[10,5,3]}]}'::jsonb
WHERE points_rule IS NULL;
