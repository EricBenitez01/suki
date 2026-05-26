-- Billing skeleton — NOT active yet (MVP uses manual payment flow)
-- When ready: set VITE_BILLING_ENABLED=true in Vercel env vars to activate

-- payments table for future Mercado Pago webhooks
CREATE TABLE IF NOT EXISTS payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mp_payment_id TEXT,
  mp_preference_id TEXT,
  amount        NUMERIC,
  currency      TEXT DEFAULT 'ARS',
  status        TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  plan          TEXT DEFAULT 'pro',
  created_at    TIMESTAMPTZ DEFAULT now(),
  updated_at    TIMESTAMPTZ DEFAULT now()
);

-- When a payment is approved, upgrade the org's profiles to pro
-- (called manually or via webhook Edge Function when billing is enabled)
CREATE OR REPLACE FUNCTION approve_org_plan(p_org_id UUID, p_plan TEXT DEFAULT 'pro')
RETURNS void AS $$
BEGIN
  UPDATE profiles SET plan = p_plan WHERE org_id = p_org_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
