import { db, env, grantMinutes, schema } from "@vaani/core";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../lib";

const Register = z.object({
  name: z.string().min(1).max(80),
  businessName: z.string().min(1).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(200),
});

export async function authRoutes(app: FastifyInstance) {
  app.post("/register", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = Register.parse(req.body);
    const email = body.email.toLowerCase();
    const exists = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
    if (exists.length) throw new HttpError(409, "An account with this email already exists", "email_taken");

    const { user, business } = await db.transaction(async (tx) => {
      const [business] = await tx.insert(schema.businesses).values({ name: body.businessName }).returning();
      const [user] = await tx
        .insert(schema.users)
        .values({ businessId: business!.id, email, name: body.name, passwordHash: await bcrypt.hash(body.password, 11) })
        .returning();
      return { user: user!, business: business! };
    });
    await grantMinutes(business.id, env.FREE_SIGNUP_MINUTES, "Free trial minutes", `signup:${business.id}`);
    const token = app.jwt.sign({ sub: user.id, businessId: business.id }, { expiresIn: "7d" });
    return { token, user: { id: user.id, name: user.name, email: user.email }, business: { id: business.id, name: business.name } };
  });

  app.post("/login", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.email.toLowerCase()));
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      throw new HttpError(401, "Invalid email or password", "invalid_credentials");
    }
    const token = app.jwt.sign({ sub: user.id, businessId: user.businessId }, { expiresIn: "7d" });
    return { token, user: { id: user.id, name: user.name, email: user.email } };
  });

  app.get("/me", { preHandler: app.authenticate }, async (req) => {
    const [row] = await db
      .select({ user: schema.users, business: schema.businesses })
      .from(schema.users)
      .innerJoin(schema.businesses, eq(schema.users.businessId, schema.businesses.id))
      .where(eq(schema.users.id, req.user.sub));
    if (!row) throw new HttpError(401, "Account not found");
    return {
      user: { id: row.user.id, name: row.user.name, email: row.user.email },
      business: { id: row.business.id, name: row.business.name, minutesBalance: Math.floor(row.business.secondsBalance / 60) },
    };
  });
}
