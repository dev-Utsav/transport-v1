import "server-only";

import { headers } from "next/headers";

import { isPracticeRequest } from "@/server/practice-flag";

export type RequestContext = {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  desk: "real" | "practice";
};

/** Browser strings can be long; the history keeps enough to tell devices apart. */
const AGENT_MAX = 200;

/**
 * Where this request came from, for the history: the first x-forwarded-for hop (Vercel sets it),
 * the browser, Vercel's request id (matches the function logs), and which desk. Outside a
 * request (cron, scripts): nothing but the real desk.
 */
export async function requestContext(): Promise<RequestContext> {
  try {
    const [h, practice] = await Promise.all([headers(), isPracticeRequest()]);
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
    return {
      ip,
      userAgent: h.get("user-agent")?.slice(0, AGENT_MAX) ?? null,
      requestId: h.get("x-vercel-id"),
      desk: practice ? "practice" : "real",
    };
  } catch {
    return { ip: null, userAgent: null, requestId: null, desk: "real" };
  }
}
