CREATE TABLE "custom_titles" (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "category" text NOT NULL,
  "tier" integer NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "static_path" text,
  "animated_path" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_custom_titles" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title_id" text NOT NULL REFERENCES "custom_titles"("id") ON DELETE CASCADE,
  "granted_by" integer REFERENCES "staff_accounts"("id") ON DELETE SET NULL,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "title_id")
);
--> statement-breakpoint
CREATE INDEX "user_custom_titles_title_idx" ON "user_custom_titles" ("title_id");
