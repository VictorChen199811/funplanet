CREATE TABLE "avatar_frames" (
  "id" text PRIMARY KEY NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "static_path" text,
  "animated_path" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
