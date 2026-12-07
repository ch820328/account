-- Drop unused legacy schedule & forecast tables (0 rows, superseded by annual_budgets).
ALTER TABLE "transactions" DROP COLUMN IF EXISTS "recurring_rule_id";
ALTER TABLE "transactions" DROP COLUMN IF EXISTS "installment_schedule_id";
DROP TABLE IF EXISTS "monthly_forecasts";
DROP TABLE IF EXISTS "installment_schedules";
DROP TABLE IF EXISTS "recurring_rules";
