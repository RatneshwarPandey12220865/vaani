import type Anthropic from "@anthropic-ai/sdk";
import { type Agent, type AgentAction, type Business, calendar, db, schema, searchKnowledge, sendWhatsApp } from "@vaani/core";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { z } from "zod";
import { formatLocal, hhmm, minutesOf, todayIn, weekdayOf, zonedToUtc } from "./time";

export interface ToolContext {
  agent: Agent;
  business: Business;
  callId: string;
  callerNumber: string | null;
  /** Ask the transport to hand the call to a human. Returns a status message. */
  transfer: (reason: string) => Promise<string>;
  /** Hang up after the current reply finishes playing. */
  endCall: () => void;
}

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const TimeStr = z.string().regex(/^\d{2}:\d{2}$/, "time must be HH:MM (24h)");

const inputs = {
  search_knowledge_base: z.object({ query: z.string().min(2) }),
  check_availability: z.object({ date: DateStr, service: z.string().optional() }),
  book_appointment: z.object({
    customer_name: z.string().min(1),
    customer_phone: z.string().min(6),
    date: DateStr,
    time: TimeStr,
    service: z.string().min(1),
  }),
  cancel_appointment: z.object({ customer_phone: z.string().min(6), date: DateStr.optional() }),
  transfer_to_human: z.object({ reason: z.string() }),
  send_whatsapp_confirmation: z.object({ customer_phone: z.string().min(6), message: z.string().min(1).max(900) }),
  end_call: z.object({}).passthrough(),
};
type ToolName = keyof typeof inputs;

const DEFINITIONS: Record<ToolName, Anthropic.Tool> = {
  search_knowledge_base: {
    name: "search_knowledge_base",
    description: "Search the business's FAQs, price list and policies. Use it for any factual question you cannot answer from the system prompt.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  check_availability: {
    name: "check_availability",
    description: "List free appointment slots on a date (business local time).",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "YYYY-MM-DD" }, service: { type: "string" } },
      required: ["date"],
    },
  },
  book_appointment: {
    name: "book_appointment",
    description: "Book an appointment after the caller has confirmed name, phone, service, date and time.",
    input_schema: {
      type: "object",
      properties: {
        customer_name: { type: "string" },
        customer_phone: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM, 24-hour, business local time" },
        service: { type: "string" },
      },
      required: ["customer_name", "customer_phone", "date", "time", "service"],
    },
  },
  cancel_appointment: {
    name: "cancel_appointment",
    description: "Cancel the caller's next upcoming appointment (optionally on a specific date).",
    input_schema: {
      type: "object",
      properties: { customer_phone: { type: "string" }, date: { type: "string" } },
      required: ["customer_phone"],
    },
  },
  transfer_to_human: {
    name: "transfer_to_human",
    description: "Transfer the call to a staff member. Use when the caller asks for a person, is upset, or needs something you cannot do.",
    input_schema: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] },
  },
  send_whatsapp_confirmation: {
    name: "send_whatsapp_confirmation",
    description: "Send the caller a WhatsApp message, e.g. a booking confirmation with date, time and address.",
    input_schema: {
      type: "object",
      properties: { customer_phone: { type: "string" }, message: { type: "string" } },
      required: ["customer_phone", "message"],
    },
  },
  end_call: {
    name: "end_call",
    description: "End the call after saying goodbye, once the caller has nothing else.",
    input_schema: { type: "object", properties: {} },
  },
};

/** Only the actions the business enabled are exposed to the model. */
export function toolsFor(agent: Agent): Anthropic.Tool[] {
  const allowed = new Set<string>(agent.allowedActions as AgentAction[]);
  return (Object.keys(DEFINITIONS) as ToolName[])
    .filter((name) => name === "search_knowledge_base" || name === "end_call" || allowed.has(name))
    .map((name) => DEFINITIONS[name]);
}

function serviceDuration(agent: Agent, service?: string): number {
  const match = agent.services.find((s) => service && s.name.toLowerCase().includes(service.toLowerCase()));
  return match?.durationMin ?? agent.services[0]?.durationMin ?? 30;
}

function calendarAuth(business: Business) {
  return business.googleRefreshToken
    ? { refreshToken: business.googleRefreshToken, calendarId: business.googleCalendarId ?? "primary" }
    : null;
}

async function busyIntervals(ctx: ToolContext, from: Date, to: Date) {
  const rows = await db
    .select({ start: schema.appointments.startsAt, end: schema.appointments.endsAt })
    .from(schema.appointments)
    .where(
      and(
        eq(schema.appointments.businessId, ctx.business.id),
        eq(schema.appointments.status, "booked"),
        lt(schema.appointments.startsAt, to),
        gte(schema.appointments.endsAt, from),
      ),
    );
  const auth = calendarAuth(ctx.business);
  const google = auth ? await calendar.getBusy(auth, from, to, ctx.business.timezone).catch(() => []) : [];
  return [...rows, ...google];
}

async function freeSlots(ctx: ToolContext, date: string, service?: string): Promise<string[]> {
  const hours = ctx.agent.businessHours[String(weekdayOf(date))];
  if (!hours) return [];
  const duration = serviceDuration(ctx.agent, service);
  const tz = ctx.business.timezone;
  const dayStart = zonedToUtc(date, hours.open, tz);
  const dayEnd = zonedToUtc(date, hours.close, tz);
  const busy = await busyIntervals(ctx, dayStart, dayEnd);
  const now = Date.now();
  const slots: string[] = [];
  for (let m = minutesOf(hours.open); m + duration <= minutesOf(hours.close); m += 30) {
    const start = zonedToUtc(date, hhmm(m), tz);
    const end = new Date(start.getTime() + duration * 60_000);
    if (start.getTime() < now + 15 * 60_000) continue;
    if (busy.some((b) => start < b.end && end > b.start)) continue;
    slots.push(hhmm(m));
  }
  return slots;
}

export async function executeTool(block: Anthropic.ToolUseBlock, ctx: ToolContext): Promise<Anthropic.ToolResultBlockParam> {
  const name = block.name as ToolName;
  const schemaFor = inputs[name];
  const result = (content: string, isError = false): Anthropic.ToolResultBlockParam => ({
    type: "tool_result",
    tool_use_id: block.id,
    content,
    ...(isError ? { is_error: true } : {}),
  });
  if (!schemaFor) return result(`Unknown tool ${block.name}`, true);
  const parsed = schemaFor.safeParse(block.input);
  if (!parsed.success) return result(`Invalid input: ${parsed.error.issues.map((i) => i.message).join("; ")}`, true);
  const input = parsed.data as Record<string, string>;
  const tz = ctx.business.timezone;

  try {
    switch (name) {
      case "search_knowledge_base": {
        const hits = await searchKnowledge(ctx.agent.id, input.query!);
        return result(hits.length ? hits.map((h) => h.content).join("\n---\n") : "No relevant information found.");
      }
      case "check_availability": {
        if (input.date! < todayIn(tz)) return result("That date is in the past.", true);
        const slots = await freeSlots(ctx, input.date!, input.service);
        if (!slots.length) return result(`No free slots on ${input.date}. The business may be closed or fully booked.`);
        return result(`Free start times on ${input.date}: ${slots.slice(0, 8).join(", ")}${slots.length > 8 ? " and more" : ""}.`);
      }
      case "book_appointment": {
        const slots = await freeSlots(ctx, input.date!, input.service);
        if (!slots.includes(input.time!)) {
          return result(`${input.time} on ${input.date} is not available. Free times: ${slots.slice(0, 6).join(", ") || "none"}.`, true);
        }
        const startsAt = zonedToUtc(input.date!, input.time!, tz);
        const endsAt = new Date(startsAt.getTime() + serviceDuration(ctx.agent, input.service) * 60_000);
        const auth = calendarAuth(ctx.business);
        const googleEventId = auth
          ? await calendar
              .createEvent(auth, {
                summary: `${input.service} — ${input.customer_name}`,
                description: `Booked by ${ctx.agent.name} (AI) on a phone call.\nPhone: ${input.customer_phone}`,
                start: startsAt,
                end: endsAt,
                timeZone: tz,
              })
              .catch(() => null)
          : null;
        await db.insert(schema.appointments).values({
          businessId: ctx.business.id,
          agentId: ctx.agent.id,
          callId: ctx.callId,
          customerName: input.customer_name!,
          customerPhone: input.customer_phone!,
          service: input.service!,
          startsAt,
          endsAt,
          googleEventId,
        });
        const when = formatLocal(startsAt, tz, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
        return result(`Booked ${input.service} for ${input.customer_name} on ${when}.`);
      }
      case "cancel_appointment": {
        const conditions = [
          eq(schema.appointments.businessId, ctx.business.id),
          eq(schema.appointments.customerPhone, input.customer_phone!),
          eq(schema.appointments.status, "booked"),
          gte(schema.appointments.startsAt, input.date ? zonedToUtc(input.date, "00:00", tz) : new Date()),
        ];
        if (input.date) conditions.push(lt(schema.appointments.startsAt, zonedToUtc(input.date, "23:59", tz)));
        const [appt] = await db
          .select()
          .from(schema.appointments)
          .where(and(...conditions))
          .orderBy(asc(schema.appointments.startsAt))
          .limit(1);
        if (!appt) return result("No upcoming appointment found for that phone number.");
        await db.update(schema.appointments).set({ status: "cancelled" }).where(eq(schema.appointments.id, appt.id));
        const auth = calendarAuth(ctx.business);
        if (auth && appt.googleEventId) await calendar.deleteEvent(auth, appt.googleEventId).catch(() => undefined);
        return result(`Cancelled the ${appt.service} appointment on ${formatLocal(appt.startsAt, tz, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}.`);
      }
      case "transfer_to_human":
        return result(await ctx.transfer(input.reason!));
      case "send_whatsapp_confirmation": {
        if (!ctx.business.whatsappPhoneNumberId || !ctx.business.whatsappToken) {
          return result("WhatsApp is not set up for this business. Tell the caller they will get a confirmation by SMS or call instead.", true);
        }
        await sendWhatsApp({
          phoneNumberId: ctx.business.whatsappPhoneNumberId,
          encryptedToken: ctx.business.whatsappToken,
          to: input.customer_phone!,
          text: input.message!,
        });
        return result("WhatsApp message sent.");
      }
      case "end_call":
        ctx.endCall();
        return result("The call will end after your goodbye.");
    }
  } catch (err) {
    return result(`Tool failed: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}
