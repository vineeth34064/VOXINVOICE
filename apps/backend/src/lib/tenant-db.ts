import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, type PrismaClient } from '@prisma/client';

type DbScope = { businessId?: string; loginEmail?: string; connectorId?: string };
const dbScope = new AsyncLocalStorage<DbScope>();

export const withTenant = <T>(businessId: string, run: () => T) => dbScope.run({ businessId }, run);
export const withLoginLookup = <T>(loginEmail: string, run: () => T) => dbScope.run({ loginEmail }, run);
export const withConnectorLookup = <T>(connectorId: string, run: () => T) => dbScope.run({ connectorId }, run);

// Set the scope on the connection that actually executes the Prisma query.
// The local settings expire at transaction end, including on a pooled connection.
export function tenantPrisma(client: PrismaClient): PrismaClient {
  const models = new Set(Prisma.dmmf.datamodel.models.map(({ name }) => name[0]!.toLowerCase() + name.slice(1)));
  const delegates = new Map<string, object>();

  function scoped<T>(run: (tx: Prisma.TransactionClient) => Promise<T>, options?: Parameters<PrismaClient['$transaction']>[1]) {
    const { businessId = '', loginEmail = '', connectorId = '' } = dbScope.getStore() ?? {};
    return client.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('voxinvoice.business_id', ${businessId}, true),
        set_config('voxinvoice.login_email', ${loginEmail}, true), set_config('voxinvoice.connector_id', ${connectorId}, true)`;
      return run(tx);
    }, options);
  }

  return new Proxy(client, {
    get(target, key) {
      if (key === '$transaction') return scoped;
      if (typeof key !== 'string' || !models.has(key)) {
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      if (!delegates.has(key)) {
        delegates.set(key, new Proxy({}, {
          get(_delegate, operation) {
            if (typeof operation !== 'string') return undefined;
            return (...args: unknown[]) => scoped(async tx => {
              const delegate = Reflect.get(tx, key);
              return Reflect.apply(Reflect.get(delegate, operation), delegate, args);
            });
          },
        }));
      }
      return delegates.get(key);
    },
  });
}

export async function assertTenantDatabase(client: PrismaClient): Promise<void> {
  const [role] = await client.$queryRaw<{ restricted: boolean; policies: bigint }[]>`
    SELECT NOT (rolsuper OR rolbypassrls OR rolcreaterole) AS restricted,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = current_schema() AND c.relrowsecurity AND c.relforcerowsecurity
         AND NOT pg_has_role(current_user, c.relowner, 'MEMBER')) AS policies
    FROM pg_roles WHERE rolname = current_user`;
  if (!role?.restricted || role.policies !== 20n) {
    throw new Error('Production requires the tenant security migration and a database runtime role without table ownership or RLS bypass.');
  }
}
