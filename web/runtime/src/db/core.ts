/*
 * Shared Continual database access for the EMWaver Air server.
 *
 * EMWaver is the second product on the Continual platform (the first is `mdl`).
 * It does NOT own its own user/credit tables — it reuses Continual's `core`
 * schema (core.users, core.wallet_accounts, core.wallet_ledger) through the
 * `continual-core` package, which is framework-agnostic and product-keyed. A
 * Firebase identity that signs in here lands in the same core.users row it would
 * on the mdl side, so wallet/credit balances are shared across both products.
 *
 * The `emwaver` Postgres schema (search_path below) is reserved for tables that
 * are EMWaver-specific; none exist yet. The shared schema is applied out-of-band
 * (continual-core/db/core-schema.sql), so getCoreRuntime().ensureSchema is a
 * verify, not a migrator.
 */
import { Pool } from "pg";
import {
  ensureCoreUserRecord as sharedEnsureCoreUserRecord,
  getSharedEntitlementState as sharedGetSharedEntitlementState,
  getWalletSummary as sharedGetWalletSummary,
  type CoreDbRuntime,
  type CoreIdentityInput,
} from "continual-core";
import { getPostgresConnectionString, getPostgresSslConfig } from "../server-env.ts";

export const EMWAVER_PRODUCT_KEY = "emwaver" as const;

let pool: Pool | undefined;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: getPostgresConnectionString(),
      max: 10,
      // emwaver first so EMWaver-specific tables resolve unqualified, then the
      // shared core schema continual-core reads/writes.
      options: "-c search_path=emwaver,core,public",
      ssl: getPostgresSslConfig(),
    });
    pool.on("error", (error) => {
      console.error("[emwaver db] pool error", error);
    });
  }
  return pool;
}

// The shared schema is applied out-of-band; nothing to migrate at runtime.
async function ensureSchema(): Promise<void> {}

const runtime: CoreDbRuntime = {
  ensureSchema,
  // continual-core is consumed via a file: link into the mdl checkout, so its
  // `.d.ts` resolves the `pg` Pool type from mdl/node_modules while we resolve
  // ours locally — the same type from two paths. Cast across that seam; esbuild
  // bundles our pg at runtime, so there is no real mismatch.
  getPool: getPool as unknown as CoreDbRuntime["getPool"],
};

export function getCoreRuntime(): CoreDbRuntime {
  return runtime;
}

/** Upsert the Continual user for a verified Firebase identity. */
export function ensureCoreUser(input: CoreIdentityInput) {
  return sharedEnsureCoreUserRecord(runtime, input);
}

/** Wallet balance + allowance/limits for the credits UI. */
export function getWalletSummary(userId: string) {
  return sharedGetWalletSummary(runtime, userId);
}

/** Whether the user has the EMWaver entitlement (pro) and where it comes from. */
export function getEmwaverEntitlement(userId: string) {
  return sharedGetSharedEntitlementState(runtime, userId, EMWAVER_PRODUCT_KEY);
}
