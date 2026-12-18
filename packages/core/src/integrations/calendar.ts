import { env } from "../config";
import { decryptSecret } from "../crypto";

/** Minimal Google Calendar client over REST (OAuth refresh-token flow). */
const SCOPES = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.readonly"];

export function googleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: `${env.API_PUBLIC_URL}/integrations/google/callback`,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES.join(" "),
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeGoogleCode(code: string): Promise<{ refreshToken: string }> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      redirect_uri: `${env.API_PUBLIC_URL}/integrations/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  const json = (await res.json()) as { refresh_token?: string; error?: string };
  if (!res.ok || !json.refresh_token) throw new Error(`Google OAuth failed: ${json.error ?? res.status}`);
  return { refreshToken: json.refresh_token };
}

const tokenCache = new Map<string, { token: string; expires: number }>();

async function accessToken(encryptedRefreshToken: string): Promise<string> {
  const cached = tokenCache.get(encryptedRefreshToken);
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID ?? "",
      client_secret: env.GOOGLE_CLIENT_SECRET ?? "",
      refresh_token: decryptSecret(encryptedRefreshToken),
      grant_type: "refresh_token",
    }),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error("Could not refresh Google access token");
  tokenCache.set(encryptedRefreshToken, { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 });
  return json.access_token;
}

export interface CalendarAuth {
  refreshToken: string; // encrypted
  calendarId: string;
}

export interface BusyInterval {
  start: Date;
  end: Date;
}

export async function getBusy(auth: CalendarAuth, from: Date, to: Date, timeZone: string): Promise<BusyInterval[]> {
  const res = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken(auth.refreshToken)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), timeZone, items: [{ id: auth.calendarId }] }),
  });
  if (!res.ok) throw new Error(`freeBusy failed (${res.status})`);
  const json = (await res.json()) as { calendars: Record<string, { busy: { start: string; end: string }[] }> };
  return (json.calendars[auth.calendarId]?.busy ?? []).map((b) => ({ start: new Date(b.start), end: new Date(b.end) }));
}

export async function createEvent(
  auth: CalendarAuth,
  event: { summary: string; description: string; start: Date; end: Date; timeZone: string },
): Promise<string> {
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(auth.calendarId)}/events`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken(auth.refreshToken)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: event.summary,
      description: event.description,
      start: { dateTime: event.start.toISOString(), timeZone: event.timeZone },
      end: { dateTime: event.end.toISOString(), timeZone: event.timeZone },
    }),
  });
  if (!res.ok) throw new Error(`Event insert failed (${res.status})`);
  return ((await res.json()) as { id: string }).id;
}

export async function deleteEvent(auth: CalendarAuth, eventId: string): Promise<void> {
  await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(auth.calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${await accessToken(auth.refreshToken)}` } },
  );
}
