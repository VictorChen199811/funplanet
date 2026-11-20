ALTER TABLE "seasons" ADD COLUMN "ichiban_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE "ichiban_draws" (
	"id" serial PRIMARY KEY NOT NULL,
	"season_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"draws" integer NOT NULL,
	"amount" integer NOT NULL,
	"hits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by_staff_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ichiban_draws" ADD CONSTRAINT "ichiban_draws_season_id_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ichiban_draws" ADD CONSTRAINT "ichiban_draws_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ichiban_draws" ADD CONSTRAINT "ichiban_draws_created_by_staff_id_staff_accounts_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff_accounts"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "ichiban_draws_season_idx" ON "ichiban_draws" USING btree ("season_id");
--> statement-breakpoint
CREATE INDEX "ichiban_draws_user_idx" ON "ichiban_draws" USING btree ("user_id");
