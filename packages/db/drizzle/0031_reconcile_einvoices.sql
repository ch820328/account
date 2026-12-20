-- Ensure einvoices table matches schema.ts while cleaning up obsolete einvoice_carriers.
DROP TABLE IF EXISTS "einvoice_carriers";

CREATE TABLE IF NOT EXISTS "einvoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "invoice_number" varchar(32) NOT NULL,
  "invoice_date" date NOT NULL,
  "carrier_name" text DEFAULT '手機條碼' NOT NULL,
  "total_amount_minor" bigint NOT NULL,
  "status" text DEFAULT '開立已確認' NOT NULL,
  "has_allowance" boolean DEFAULT false NOT NULL,
  "seller_ban" varchar(16),
  "seller_name" text NOT NULL,
  "seller_address" text,
  "buyer_ban" varchar(16),
  "items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "matched_transaction_id" uuid REFERENCES "transactions"("id") ON DELETE set null,
  "match_confidence" varchar(24),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "einvoices_user_invoice_number_unique" UNIQUE("user_id", "invoice_number")
);
CREATE INDEX IF NOT EXISTS "einvoices_user_date_idx" ON "einvoices" ("user_id", "invoice_date");
CREATE INDEX IF NOT EXISTS "einvoices_matched_tx_idx" ON "einvoices" ("matched_transaction_id");
