import { calendar, db, encryptSecret, env, schema } from "@vaani/core";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { badRequest, HttpError } from "../lib";
import { enqueueWebhook } from "../webhooks";

export async function settingsRoutes(app: FastifyInstance) {
  app.get("/settings", { preHandler: app.authenticate }, async (req) => {
    const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, req.user.businessId));
    if (!b) throw new HttpError(404, "Business not found");
    return {
      business: { id: b.id, name: b.name, timezone: b.timezone },
      integrations: {
        googleCalendar: { connected: Boolean(b.googleRefreshToken), calendarId: b.googleCalendarId, available: Boolean(env.GOOGLE_CLIENT_ID) },
        whatsapp: { connected: Boolean(b.whatsappToken), phoneNumberId: b.whatsappPhoneNumberId },
        webhook: { url: b.webhookUrl },
      },
    };
  });

  app.put("/settings/business", { preHandler: app.authenticate }, async (req) => {
    const body = z.object({ name: z.string().min(1).max(120), timezone: z.string().min(1) }).parse(req.body);
    try {
      new Intl.DateTimeFormat("en", { timeZone: body.timezone });
    } catch {
      throw badRequest("Unknown time zone");
    }
    await db.update(schema.businesses).set(body).where(eq(schema.businesses.id, req.user.businessId));
    return { ok: true };
  });

  app.put("/settings/whatsapp", { preHandler: app.authenticate }, async (req) => {
    const body = z.object({ phoneNumberId: z.string().min(5), token: z.string().min(20) }).parse(req.body);
    await db
      .update(schema.businesses)
      .set({ whatsappPhoneNumberId: body.phoneNumberId, whatsappToken: encryptSecret(body.token) })
      .where(eq(schema.businesses.id, req.user.businessId));
    return { ok: true };
  });

  /** Set the CRM webhook URL. The signing secret is returned once. */
  app.put("/settings/webhook", { preHandler: app.authenticate }, async (req) => {
    const { url } = z.object({ url: z.string().url().startsWith("https://", "Webhook URL must use HTTPS").or(z.literal("")) }).parse(req.body);
    const secret = url ? `whsec_${randomBytes(24).toString("hex")}` : null;
    await db
      .update(schema.businesses)
      .set({ webhookUrl: url || null, webhookSecret: secret })
      .where(eq(schema.businesses.id, req.user.businessId));
    return { url: url || null, secret };
  });

  app.post("/settings/webhook/test", { preHandler: app.authenticate }, async (req) => {
    const id = await enqueueWebhook(req.user.businessId, "test.ping", { message: "Hello from Vaani" });
    if (!id) throw badRequest("Set a webhook URL first");
    return { deliveryId: id };
  });

  // ---------- Google Calendar OAuth ----------
  app.get("/integrations/google/start", { preHandler: app.authenticate }, async (req) => {
    if (!env.GOOGLE_CLIENT_ID) throw badRequest("Google OAuth is not configured on this server");
    const state = app.jwt.sign({ businessId: req.user.businessId, purpose: "google-oauth" }, { expiresIn: "10m" });
    return { url: calendar.googleAuthUrl(state) };
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/integrations/google/callback", async (req, reply) => {
    const back = (status: string) => reply.redirect(`${env.WEB_ORIGIN}/settings?google=${status}`);
    if (req.query.error || !req.query.code || !req.query.state) return back("cancelled");
    let businessId: string;
    try {
      const claims = app.jwt.verify<{ businessId: string; purpose: string }>(req.query.state);
      if (claims.purpose !== "google-oauth") throw new Error("bad purpose");
      businessId = claims.businessId;
    } catch {
      return back("invalid_state");
    }
    try {
      const { refreshToken } = await calendar.exchangeGoogleCode(req.query.code);
      await db
        .update(schema.businesses)
        .set({ googleRefreshToken: encryptSecret(refreshToken) })
        .where(eq(schema.businesses.id, businessId));
      return back("connected");
    } catch {
      return back("failed");
    }
  });

  app.delete("/integrations/google", { preHandler: app.authenticate }, async (req) => {
    await db.update(schema.businesses).set({ googleRefreshToken: null }).where(eq(schema.businesses.id, req.user.businessId));
    return { ok: true };
  });
}
