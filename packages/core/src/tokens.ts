import { jwtVerify, SignJWT } from "jose";
import { env } from "./config";

const secret = new TextEncoder().encode(env.JWT_SECRET);

/**
 * Short-lived tokens the dashboard API mints so the browser can open a
 * WebSocket directly to a voice node (test calls and live monitoring)
 * without the voice node needing database access for auth.
 */
export type VoiceTokenClaims =
  | { kind: "test"; agentId: string; businessId: string }
  | { kind: "monitor"; callId: string; businessId: string };

export async function signVoiceToken(claims: VoiceTokenClaims, ttl = "10m"): Promise<string> {
  return new SignJWT({ ...claims }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(ttl).sign(secret);
}

export async function verifyVoiceToken(token: string): Promise<VoiceTokenClaims> {
  const { payload } = await jwtVerify(token, secret);
  return payload as unknown as VoiceTokenClaims;
}
