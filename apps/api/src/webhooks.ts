import { db, getWebhookQueue, hmacSha256Hex, schema } from "@vaani/core";
import { eq } from "drizzle-orm";

/**
 * Outbound webhooks to the business's CRM. Each delivery is persisted, then
 * sent by a BullMQ job with exponential backoff. Payloads are signed:
 *   X-Vaani-Signature: sha256=HMAC_SHA256(secret, `${timestamp}.${body}`)
 */
export async function enqueueWebhook(businessId: string, event: string, data: Record<string, unknown>) {
  const [business] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, businessId));
  if (!business?.webhookUrl) return null;
  const [delivery] = await db
    .insert(schema.webhookDeliveries)
    .values({ businessId, event, payload: { event, data, createdAt: new Date().toISOString() } })
    .returning();
  await getWebhookQueue().add("deliver", { deliveryId: delivery!.id }, { jobId: `wh-${delivery!.id}` });
  return delivery!.id;
}

export async function deliverWebhook(deliveryId: string, attempt: number) {
  const [row] = await db
    .select({ d: schema.webhookDeliveries, b: schema.businesses })
    .from(schema.webhookDeliveries)
    .innerJoin(schema.businesses, eq(schema.webhookDeliveries.businessId, schema.businesses.id))
    .where(eq(schema.webhookDeliveries.id, deliveryId));
  if (!row || !row.b.webhookUrl || !row.b.webhookSecret) return;

  const body = JSON.stringify(row.d.payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = hmacSha256Hex(row.b.webhookSecret, `${timestamp}.${body}`);
  let status = 0;
  let error: string | null = null;
  try {
    const res = await fetch(row.b.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vaani-Event": row.d.event,
        "X-Vaani-Timestamp": timestamp,
        "X-Vaani-Signature": `sha256=${signature}`,
        "X-Vaani-Delivery": row.d.id,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  await db
    .update(schema.webhookDeliveries)
    .set({ attempts: attempt, responseCode: status || null, lastError: error, status: error ? "failed" : "delivered" })
    .where(eq(schema.webhookDeliveries.id, deliveryId));
  if (error) throw new Error(error); // BullMQ retries with backoff
}
