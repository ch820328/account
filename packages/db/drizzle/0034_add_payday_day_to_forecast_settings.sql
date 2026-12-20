ALTER TABLE "forecast_settings" ADD COLUMN IF NOT EXISTS "payday_day" integer NOT NULL DEFAULT 25;
