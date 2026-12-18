import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import { env, isProd, redis } from "@vaani/core";
import Fastify, { type FastifyRequest } from "fastify";
import rawBody from "fastify-raw-body";
import { ZodError } from "zod";
import { HttpError } from "./lib";
import { agentRoutes } from "./routes/agents";
import { analyticsRoutes } from "./routes/analytics";
import { authRoutes } from "./routes/auth";
import { billingRoutes } from "./routes/billing";
import { callRoutes } from "./routes/calls";
import { settingsRoutes } from "./routes/settings";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    /** Session tokens carry `sub`; short-lived purpose tokens (e.g. OAuth state) carry `purpose` instead. */
    payload: { sub: string; businessId: string } | { businessId: string; purpose: string };
    user: { sub: string; businessId: string };
  }
}
declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest) => Promise<void>;
  }
}

export async function buildApp() {
  const app = Fastify({ logger: { level: isProd ? "info" : "debug" }, trustProxy: true, bodyLimit: 1024 * 1024 });
  await app.register(cors, { origin: [env.WEB_ORIGIN], credentials: true });
  await app.register(jwt, { secret: env.JWT_SECRET });
  await app.register(rawBody, { global: false, runFirst: true });
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute", redis });

  app.decorate("authenticate", async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, "Authentication required", "unauthorized");
    }
    // Purpose tokens (OAuth state) share the signing key; never accept them as sessions.
    if (typeof req.user?.sub !== "string" || "purpose" in req.user) throw new HttpError(401, "Authentication required", "unauthorized");
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: "validation_error", message: err.issues[0]?.message ?? "Invalid request", issues: err.issues });
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const message = err instanceof Error ? err.message : "Request failed";
    return reply.status(status).send({ error: "error", message: status >= 500 ? "Internal server error" : message });
  });

  app.get("/health", async () => ({ ok: true }));
  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(agentRoutes, { prefix: "/agents" });
  await app.register(callRoutes);
  await app.register(analyticsRoutes);
  await app.register(settingsRoutes);
  await app.register(billingRoutes);
  return app;
}
