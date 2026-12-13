-- Runtime connections carry a verified tenant on each transaction. A missing
-- tenant sees no business records. Credential lookup has separate read policies.
DO $$
DECLARE
  table_name text;
  predicate text := '"businessId" = NULLIF(current_setting(''voxinvoice.business_id'', true), '''')::uuid';
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'roles', 'users', 'devices', 'customers', 'tax_configurations', 'products',
    'price_records', 'invoice_drafts', 'approvals', 'tally_connections',
    'tally_vouchers', 'communications', 'audit_logs', 'system_settings',
    'notification_events', 'integration_errors'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (%s) WITH CHECK (%s)', table_name, predicate, predicate);
  END LOOP;
END $$;

DROP POLICY tenant_isolation ON audit_logs;
CREATE POLICY tenant_audit_read ON audit_logs FOR SELECT
  USING ("businessId" = NULLIF(current_setting('voxinvoice.business_id', true), '')::uuid);
CREATE POLICY tenant_audit_record ON audit_logs FOR INSERT
  WITH CHECK ("businessId" = NULLIF(current_setting('voxinvoice.business_id', true), '')::uuid);

ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON businesses
  USING (id = NULLIF(current_setting('voxinvoice.business_id', true), '')::uuid);

ALTER TABLE permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON permissions
  USING (EXISTS (SELECT 1 FROM roles r WHERE r.id = permissions."roleId"));

ALTER TABLE invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_items FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoice_items
  USING (EXISTS (SELECT 1 FROM invoice_drafts d WHERE d.id = invoice_items."draftId"))
  WITH CHECK (
    EXISTS (SELECT 1 FROM invoice_drafts d WHERE d.id = invoice_items."draftId")
    AND EXISTS (SELECT 1 FROM products p WHERE p.id = invoice_items."productId")
  );

ALTER TABLE connector_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connector_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON connector_sessions
  USING (EXISTS (SELECT 1 FROM devices d WHERE d.id = connector_sessions."deviceId"));

CREATE POLICY login_lookup ON users FOR SELECT
  USING (email = NULLIF(current_setting('voxinvoice.login_email', true), ''));
CREATE POLICY login_role_lookup ON roles FOR SELECT
  USING (EXISTS (SELECT 1 FROM users u WHERE u."roleId" = roles.id
    AND u.email = NULLIF(current_setting('voxinvoice.login_email', true), '')));
CREATE POLICY connector_lookup ON devices FOR SELECT
  USING (id::text = NULLIF(current_setting('voxinvoice.connector_id', true), '') AND "deviceType" = 'TALLY_CONNECTOR');
