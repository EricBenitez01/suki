-- Allow admins to read and update profiles within their own org
-- (needed for team management UI)

-- Admins can read all profiles in their org
CREATE POLICY "admins_read_org_profiles"
  ON profiles FOR SELECT
  USING (
    org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1)
  );

-- Admins can update status/plan of profiles in their org (except their own role)
CREATE POLICY "admins_update_org_profiles"
  ON profiles FOR UPDATE
  USING (
    id <> auth.uid()
    AND org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1)
    AND (SELECT role FROM profiles WHERE id = auth.uid() LIMIT 1) = 'admin'
  )
  WITH CHECK (
    org_id = (SELECT org_id FROM profiles WHERE id = auth.uid() LIMIT 1)
  );
