import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('enforces tenant reads, writes and narrowly scoped credential lookups in PostgreSQL', async () => {
  const db = new PGlite();
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const connector = '11111111-1111-4111-8111-111111111112';
  try {
    for (const migration of ['0001_init', '0002_tenant_row_security']) {
      const sql = await readFile(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8');
      await db.exec(sql.replace(/^\uFEFF/, ''));
    }
    for (const [id, label] of [[a, 'Apex'], [b, 'Other']]) {
      await db.query('INSERT INTO businesses (id, name, "legalName", address, state, "stateCode", "updatedAt") VALUES ($1, $2, $2, $2, $2, \'29\', now())', [id, label]);
      await db.query('INSERT INTO roles (id, "businessId", name) VALUES ($1, $1, \'OWNER\')', [id]);
      await db.query('INSERT INTO users (id, "businessId", "roleId", email, "fullName", "passwordHash", "updatedAt") VALUES ($1, $1, $1, $2, $2, \'fixture\', now())', [id, `${label.toLowerCase()}@example.test`]);
      await db.query('INSERT INTO products (id, "businessId", sku, name, "hsnCode", unit, "gstRatePercent", "sellingPrice", "updatedAt") VALUES ($1, $1, $2, $2, \'3102\', \'bag\', 5, 280, now())', [id, label]);
    }
    await db.query('INSERT INTO devices (id, "businessId", "deviceName", "deviceType") VALUES ($1, $2, \'Connector\', \'TALLY_CONNECTOR\')', [connector, a]);
    await db.exec('CREATE ROLE runtime_test NOBYPASSRLS; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO runtime_test; SET ROLE runtime_test');
    expect((await db.query('SELECT name FROM products')).rows).toEqual([]);
    await db.query("SELECT set_config('voxinvoice.business_id', $1, false)", [a]);
    expect((await db.query('SELECT name FROM products')).rows).toEqual([{ name: 'Apex' }]);
    expect((await db.query("UPDATE products SET name = 'changed' WHERE id = $1 RETURNING id", [b])).rows).toEqual([]);
    await expect(db.query('UPDATE products SET "businessId" = $1 WHERE id = $2', [b, a])).rejects.toThrow(/row-level security/);
    await db.query("SELECT set_config('voxinvoice.business_id', '', false), set_config('voxinvoice.login_email', $1, false)", ['other@example.test']);
    expect((await db.query('SELECT email FROM users JOIN roles ON roles.id = users."roleId"')).rows).toEqual([{ email: 'other@example.test' }]);
    expect((await db.query("UPDATE users SET \"fullName\" = 'changed' RETURNING id")).rows).toEqual([]);
    expect((await db.query('SELECT id FROM devices')).rows).toEqual([]);
    await db.query("SELECT set_config('voxinvoice.connector_id', $1, false)", [connector]);
    expect((await db.query('SELECT id FROM devices')).rows).toEqual([{ id: connector }]);
    expect((await db.query('SELECT id FROM products')).rows).toEqual([]);
  } finally {
    await db.close();
  }
}, 15000);
