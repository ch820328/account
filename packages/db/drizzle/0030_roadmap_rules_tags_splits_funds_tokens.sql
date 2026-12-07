-- Phase 2 Roadmap Schema Migration:
-- Adds soft-delete on transactions + categorization_rules, tags, transaction_tags,
-- transaction_splits, sinking_funds, and api_tokens.

ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;

CREATE TABLE IF NOT EXISTS "categorization_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "pattern" text NOT NULL,
  "match_type" text DEFAULT 'contains' NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "categories"("id") ON DELETE cascade,
  "note_override" text,
  "priority" integer DEFAULT 100 NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "categorization_rules_user_priority_idx" ON "categorization_rules" ("user_id", "priority");

CREATE TABLE IF NOT EXISTS "tags" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "name" varchar(48) NOT NULL,
  "color" varchar(24) DEFAULT '#38bdf8' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tags_user_name_unique" UNIQUE("user_id", "name")
);

CREATE TABLE IF NOT EXISTS "transaction_tags" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL REFERENCES "transactions"("id") ON DELETE cascade,
  "tag_id" uuid NOT NULL REFERENCES "tags"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "transaction_tags_tx_tag_unique" UNIQUE("transaction_id", "tag_id")
);
CREATE INDEX IF NOT EXISTS "transaction_tags_tag_idx" ON "transaction_tags" ("tag_id");

CREATE TABLE IF NOT EXISTS "transaction_splits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "transaction_id" uuid NOT NULL REFERENCES "transactions"("id") ON DELETE cascade,
  "category_id" uuid REFERENCES "categories"("id") ON DELETE set null,
  "amount_minor" bigint NOT NULL,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "transaction_splits_tx_idx" ON "transaction_splits" ("transaction_id");

CREATE TABLE IF NOT EXISTS "sinking_funds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "icon" text DEFAULT '🎯' NOT NULL,
  "color" varchar(24) DEFAULT '#38bdf8' NOT NULL,
  "target_amount_minor" bigint NOT NULL,
  "allocated_amount_minor" bigint DEFAULT 0 NOT NULL,
  "monthly_contribution_minor" bigint DEFAULT 0 NOT NULL,
  "target_date" date,
  "account_id" uuid REFERENCES "accounts"("id") ON DELETE set null,
  "note" text,
  "archived" boolean DEFAULT false NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "sinking_funds_user_idx" ON "sinking_funds" ("user_id");

CREATE TABLE IF NOT EXISTS "api_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "name" varchar(64) NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "token_prefix" varchar(16) NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "api_tokens_user_idx" ON "api_tokens" ("user_id");
