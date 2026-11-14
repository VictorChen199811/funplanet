CREATE TABLE "site_notice" (
  "id" integer PRIMARY KEY DEFAULT 1,
  "active" boolean NOT NULL DEFAULT false,
  "title" text NOT NULL DEFAULT '',
  "body" text NOT NULL DEFAULT '',
  "image_path" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "site_notice_singleton" CHECK ("id" = 1)
);

INSERT INTO "site_notice" ("id") VALUES (1);
