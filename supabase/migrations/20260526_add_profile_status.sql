-- Add status field to profiles for beta access control
-- existing users and admin-created users → 'active'
-- self-signups via the app form → trigger sets 'pending' for non-org_code signups

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'pending', 'suspended'));

-- New self-signups (no org_code = creating a new org) start as pending.
-- Admin can flip to active via Supabase dashboard or admin panel.
-- Users invited with an org_code join an existing org and are also pending
-- until activated (admins of existing orgs handle team members separately).
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  target_org_id UUID;
  user_role     TEXT := 'admin';
  incoming_code TEXT := NEW.raw_user_meta_data->>'org_code';
  initial_status TEXT := 'pending';
BEGIN
  IF incoming_code IS NOT NULL AND incoming_code <> '' THEN
    SELECT id INTO target_org_id FROM orgs WHERE id::text = incoming_code LIMIT 1;
    IF target_org_id IS NOT NULL THEN
      user_role := 'operador';
    END IF;
  END IF;

  IF target_org_id IS NULL THEN
    INSERT INTO orgs (nombre) VALUES (NEW.email) RETURNING id INTO target_org_id;
  END IF;

  INSERT INTO profiles (id, org_id, nombre, role, status)
  VALUES (
    NEW.id,
    target_org_id,
    COALESCE(NEW.raw_user_meta_data->>'nombre', split_part(NEW.email, '@', 1)),
    user_role,
    initial_status
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Activate existing users (they were created before this gate existed)
UPDATE profiles SET status = 'active' WHERE status = 'pending';
