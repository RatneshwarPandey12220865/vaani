import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "./db/client";

/** Per-minute billing: talk time is rounded up to whole minutes. */
export function billableSeconds(durationSec: number): number {
  if (durationSec <= 0) return 0;
  return Math.ceil(durationSec / 60) * 60;
}

export const MINUTE_PACKS = {
  starter: { minutes: 100, priceInr: 499 },
  growth: { minutes: 500, priceInr: 1999 },
  scale: { minutes: 2000, priceInr: 6999 },
} as const;
export type MinutePack = keyof typeof MINUTE_PACKS;

export async function hasTalkTime(businessId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.businesses.id })
    .from(schema.businesses)
    .where(and(eq(schema.businesses.id, businessId), gt(schema.businesses.secondsBalance, 0)));
  return rows.length > 0;
}

/** Charge a finished call exactly once (idempotent on callId). */
export async function chargeCall(businessId: string, callId: string, durationSec: number) {
  const seconds = billableSeconds(durationSec);
  if (!seconds) return;
  await db.transaction(async (tx) => {
    const ref = `call:${callId}`;
    const existing = await tx.select({ id: schema.usageLedger.id }).from(schema.usageLedger).where(eq(schema.usageLedger.externalRef, ref));
    if (existing.length) return;
    await tx.insert(schema.usageLedger).values({ businessId, deltaSeconds: -seconds, reason: "Call", callId, externalRef: ref });
    await tx
      .update(schema.businesses)
      .set({ secondsBalance: sql`GREATEST(${schema.businesses.secondsBalance} - ${seconds}, 0)` })
      .where(eq(schema.businesses.id, businessId));
  });
}

export async function grantMinutes(businessId: string, minutes: number, reason: string, externalRef: string) {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: schema.usageLedger.id })
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.externalRef, externalRef));
    if (existing.length) return false;
    await tx.insert(schema.usageLedger).values({ businessId, deltaSeconds: minutes * 60, reason, externalRef });
    await tx
      .update(schema.businesses)
      .set({ secondsBalance: sql`${schema.businesses.secondsBalance} + ${minutes * 60}` })
      .where(eq(schema.businesses.id, businessId));
    return true;
  });
}
