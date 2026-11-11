ALTER TABLE "events" ALTER COLUMN "prizes" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "prizes" TYPE jsonb USING (
  CASE
    WHEN "prizes" IS NULL OR btrim("prizes") = '' THEN '[]'::jsonb
    ELSE jsonb_build_array(jsonb_build_object('label', '', 'name', "prizes", 'quantity', null))
  END
);
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "prizes" SET DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "events" ALTER COLUMN "prizes" SET NOT NULL;
