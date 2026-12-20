ALTER TABLE "category_budgets" ADD COLUMN IF NOT EXISTS "year" integer NOT NULL DEFAULT 2026;
ALTER TABLE "category_budgets" DROP CONSTRAINT IF EXISTS "category_budgets_user_category_unique";
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'category_budgets_user_year_category_unique') THEN
    ALTER TABLE "category_budgets" ADD CONSTRAINT "category_budgets_user_year_category_unique" UNIQUE ("user_id", "year", "category_id");
  END IF;
END $$;
