import { db, redis, schema } from "@vaani/core";
import { and, count, eq, gte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

export async function analyticsRoutes(app: FastifyInstance) {
  app.get("/analytics", { preHandler: app.authenticate }, async (req) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const since = new Date(Date.now() - days * 86_400_000);
    const scope = and(eq(schema.calls.businessId, req.user.businessId), gte(schema.calls.startedAt, since));

    const [perDay, byIntent, bySentiment, totals, bookings, recentLatency] = await Promise.all([
      db
        .select({
          day: sql<string>`to_char(date_trunc('day', ${schema.calls.startedAt}), 'YYYY-MM-DD')`,
          calls: count(),
          minutes: sql<number>`round(sum(${schema.calls.durationSec}) / 60.0)::int`,
        })
        .from(schema.calls)
        .where(scope)
        .groupBy(sql`1`)
        .orderBy(sql`1`),
      db
        .select({ intent: schema.calls.intent, calls: count() })
        .from(schema.calls)
        .where(and(scope, sql`${schema.calls.intent} is not null`))
        .groupBy(schema.calls.intent),
      db
        .select({ sentiment: schema.calls.sentiment, calls: count() })
        .from(schema.calls)
        .where(and(scope, sql`${schema.calls.sentiment} is not null`))
        .groupBy(schema.calls.sentiment),
      db
        .select({
          calls: count(),
          avgDurationSec: sql<number>`coalesce(avg(${schema.calls.durationSec}), 0)::int`,
          transferred: sql<number>`count(*) filter (where ${schema.calls.status} = 'transferred')::int`,
          hotLeads: sql<number>`count(*) filter (where ${schema.calls.leadScore} >= 70)::int`,
        })
        .from(schema.calls)
        .where(scope),
      db
        .select({ bookings: count() })
        .from(schema.appointments)
        .where(and(eq(schema.appointments.businessId, req.user.businessId), gte(schema.appointments.createdAt, since))),
      redis.lrange(`latency:${req.user.businessId}`, 0, 499),
    ]);

    const latencies = recentLatency.map(Number).filter((n) => Number.isFinite(n));
    return {
      days,
      totals: { ...totals[0], bookings: bookings[0]?.bookings ?? 0 },
      perDay,
      byIntent,
      bySentiment,
      latency: { p50: percentile(latencies, 50), p95: percentile(latencies, 95), samples: latencies.length },
    };
  });
}
