-- Add plan tier to profiles
-- starter = default (100 product limit), pro = unlimited
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'starter'
  CHECK (plan IN ('starter', 'pro'));
