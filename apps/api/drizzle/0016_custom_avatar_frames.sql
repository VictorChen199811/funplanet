ALTER TABLE "avatar_frames" ADD COLUMN "name" text;
ALTER TABLE "users" ADD COLUMN "equipped_frame_id" text;
CREATE TABLE "user_avatar_frames" (
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "frame_id" text NOT NULL REFERENCES "avatar_frames"("id") ON DELETE CASCADE,
  "granted_by" integer REFERENCES "staff_accounts"("id") ON DELETE SET NULL,
  "granted_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "frame_id")
);
CREATE INDEX "user_avatar_frames_frame_idx" ON "user_avatar_frames" ("frame_id");
