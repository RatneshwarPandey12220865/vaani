import { db, env, grantMinutes, hmacSha256Hex, MINUTE_PACKS, redis, safeEqual, schema } from "@vaani/core";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { badRequest, HttpError } from "../lib";

/**
 * Per-minute prepaid billing with Razorpay.
 * 1. POST /billing/orders creates a Razorpay order (amount in paise).
 * 2. The browser opens Razorpay Checkout; on success it POSTs the signed
 *    result to /billing/verify (HMAC of `order_id|payment_id`).
 * 3. The `payment.captured` webhook is the source of truth if the browser
 *    never comes back. Grants are idempotent on the payment id.
 */
const orderKey = (orderId: string) => `rzp:order:${orderId}`;

function razorpayAuth() {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw badRequest("Razorpay is not configured");
  return "Basic " + Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
}

async function fulfil(orderId: string, paymentId: string) {
  const raw = await redis.get(orderKey(orderId));
  if (!raw) return false;
  const { businessId, pack } = JSON.parse(raw) as { businessId: string; pack: keyof typeof MINUTE_PACKS };
  return grantMinutes(businessId, MINUTE_PACKS[pack].minutes, `Purchased ${pack} pack`, `razorpay:${paymentId}`);
}

export async function billingRoutes(app: FastifyInstance) {
  app.get("/billing", { preHandler: app.authenticate }, async (req) => {
    const [b] = await db.select({ seconds: schema.businesses.secondsBalance }).from(schema.businesses).where(eq(schema.businesses.id, req.user.businessId));
    const ledger = await db
      .select()
      .from(schema.usageLedger)
      .where(eq(schema.usageLedger.businessId, req.user.businessId))
      .orderBy(desc(schema.usageLedger.createdAt))
      .limit(30);
    return {
      minutesBalance: Math.floor((b?.seconds ?? 0) / 60),
      packs: MINUTE_PACKS,
      ledger,
      razorpayKeyId: env.RAZORPAY_KEY_ID ?? null,
    };
  });

  app.post("/billing/orders", { preHandler: app.authenticate }, async (req) => {
    const { pack } = z.object({ pack: z.enum(["starter", "growth", "scale"]) }).parse(req.body);
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: razorpayAuth(), "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: MINUTE_PACKS[pack].priceInr * 100,
        currency: "INR",
        receipt: `vaani_${Date.now()}`,
        notes: { businessId: req.user.businessId, pack },
      }),
    });
    const order = (await res.json()) as { id: string; amount: number; currency: string; error?: { description: string } };
    if (!res.ok) throw new HttpError(502, order.error?.description ?? "Could not create order");
    await redis.set(orderKey(order.id), JSON.stringify({ businessId: req.user.businessId, pack }), "EX", 86_400);
    return { orderId: order.id, amount: order.amount, currency: order.currency, keyId: env.RAZORPAY_KEY_ID };
  });

  app.post("/billing/verify", { preHandler: app.authenticate }, async (req) => {
    const body = z
      .object({ razorpay_order_id: z.string(), razorpay_payment_id: z.string(), razorpay_signature: z.string() })
      .parse(req.body);
    const expected = hmacSha256Hex(env.RAZORPAY_KEY_SECRET ?? "", `${body.razorpay_order_id}|${body.razorpay_payment_id}`);
    if (!safeEqual(expected, body.razorpay_signature)) throw new HttpError(400, "Invalid payment signature");
    await fulfil(body.razorpay_order_id, body.razorpay_payment_id);
    return { ok: true };
  });

  app.post("/billing/razorpay-webhook", { config: { rawBody: true } }, async (req) => {
    const sig = req.headers["x-razorpay-signature"];
    const raw = typeof req.rawBody === "string" ? req.rawBody : (req.rawBody?.toString("utf8") ?? "");
    if (!env.RAZORPAY_WEBHOOK_SECRET || typeof sig !== "string" || !safeEqual(hmacSha256Hex(env.RAZORPAY_WEBHOOK_SECRET, raw), sig)) {
      throw new HttpError(400, "Invalid webhook signature");
    }
    const event = JSON.parse(raw) as { event: string; payload: { payment?: { entity: { id: string; order_id: string } } } };
    if (event.event === "payment.captured" && event.payload.payment) {
      await fulfil(event.payload.payment.entity.order_id, event.payload.payment.entity.id);
    }
    return { ok: true };
  });
}
