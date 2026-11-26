// 2026-11-26 16:36 +03: Zitadel HTTP SMS provider handler, Boss 2231, job 136
/*
FILE:      src/zitadel.ts
CREATED:   2026-11-26 16:36 +03
TASK:      job 136 (Boss 2231: Zitadel)
AUTHOR:    M Alhassoun
WHAT:      Zitadel v4 "HTTP" SMS provider handler: Zitadel posts one JSON per SMS (recipient number and the rendered
           text), the handler verifies the ZITADEL-Signature header and sends the text through kwtSMS.
WHY:       Zitadel orgs in Kuwait can send their codes from their own kwtSMS account and Sender ID. Zitadel sends the
           number with a "+" and has no kwtSMS provider, so it cannot post to kwtSMS directly.
USAGE:     import { createZitadelHandler } from "kwtsms-auth-relay/zitadel";
           export const POST = createZitadelHandler({ kwtsms: { username, password, senderId, live: true }, signingKey });
DEPENDS:   ./relay (shared send path). Contract read 2026-11-26 in zitadel/zitadel: internal/notification/types/user_phone.go
           (generateSms, webhook branch, lines 71-93), internal/notification/channels/webhook/channel.go (5 s timeout,
           non-2xx = failure, header ZITADEL-Signature) and pkg/actions/signing.go (t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<body>">).
*/

import { createRelay, json, readEnv, MAX_BODY_BYTES, TAG, type RelayOptions } from "./relay";

export type { RelayOptions, Store, SmsClient, KwtsmsConfig } from "./relay";

/** The part of Zitadel's SMS webhook body this handler reads. */
export interface ZitadelSmsPayload {
  contextInfo?: { recipientPhoneNumber?: string; eventType?: string; provider?: unknown };
  templateData?: { text?: string };
  args?: Record<string, unknown>;
}

export interface ZitadelHandlerOptions extends RelayOptions {
  /** The signingKey Zitadel returned when the HTTP provider was added. Default env ZITADEL_SIGNING_KEY. Min 8 characters. */
  signingKey?: string;
  /** Max age of the signature timestamp in seconds. Default 300 (Zitadel's own default). */
  toleranceSeconds?: number;
}

const MIN_KEY = 8;
const enc = new TextEncoder();

function hexToBytes(h: string): Uint8Array | null {
  if (h.length === 0 || h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * Same checks as Zitadel's pkg/actions ValidatePayload: header "t=<unix>,v1=<hex>[,v1=<hex>]", every part must be
 * key=value, v1 values that are not hex are skipped, at least one v1 must match HMAC-SHA256(key, "<t>.<body>"),
 * and t must be within the tolerance.
 */
export async function verifyZitadelSignature(
  raw: string,
  header: string | null,
  signingKey: string,
  toleranceSeconds = 300,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!header) return false;
  let t: string | undefined;
  const sigs: Uint8Array[] = [];
  for (const pair of header.split(",")) {
    const parts = pair.split("=");
    if (parts.length !== 2) return false;
    if (parts[0] === "t") {
      if (!/^-?\d+$/.test(parts[1])) return false;
      t = parts[1];
    } else if (parts[0] === "v1") {
      const b = hexToBytes(parts[1]);
      if (b) sigs.push(b);
    }
  }
  if (t === undefined || sigs.length === 0) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(signingKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${raw}`)));
  let ok = false;
  for (const s of sigs) if (sameBytes(expected, s)) ok = true;
  return ok;
}

export function createZitadelHandler(options: ZitadelHandlerOptions): (req: Request) => Promise<Response> {
  const signingKey = options.signingKey ?? readEnv("ZITADEL_SIGNING_KEY");
  if (!signingKey) throw new Error(`${TAG} signingKey (or env ZITADEL_SIGNING_KEY) is required`);
  if (signingKey.length < MIN_KEY) throw new Error(`${TAG} the Zitadel signing key must be at least ${MIN_KEY} characters`);
  const tolerance = options.toleranceSeconds ?? 300;
  // Zitadel waits 5 s; no resend cooldown (a new code is a new request on purpose), 10 per number per hour
  const relay = createRelay({ cooldownSeconds: 0, maxPerHour: 10, ...options });

  return async function zitadelHandler(req: Request): Promise<Response> {
    if (req.method !== "POST") return json(405, { status: "method_not_allowed" });
    const len = Number(req.headers.get("content-length") ?? 0);
    if (len > MAX_BODY_BYTES) return json(413, { status: "too_large" });
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { status: "too_large" });
    if (!(await verifyZitadelSignature(raw, req.headers.get("zitadel-signature"), signingKey, tolerance))) {
      return json(401, { status: "unauthorized" });
    }
    let body: ZitadelSmsPayload;
    try {
      body = JSON.parse(raw) as ZitadelSmsPayload;
    } catch {
      return json(400, { status: "bad_json" });
    }
    const phone = String(body.contextInfo?.recipientPhoneNumber ?? "");
    const text = String(body.templateData?.text ?? "");
    // Zitadel sends no event id; the same number and text inside the dedupe window is a retry. The text holds the
    // code, so only its hash goes into the store key.
    const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
    const hash = Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
    const result = await relay.send({ phone, message: text, eventKey: `zitadel:${phone.replace(/\D/g, "")}:${hash}` });
    // Policy of the Clerk and Neon handlers: a retry cannot fix a refusal or a kwtSMS ERR code (wrong Sender ID,
    // empty balance), so those answer 200 and are logged; 503 only when nothing left the server, so Zitadel retries.
    if (result.status === "not_sent") return json(503, { status: "not_sent" });
    if (result.status === "refused") return json(200, { status: "refused", reason: result.reason });
    if (result.status === "failed") return json(200, { status: "failed", code: result.code ?? "UNKNOWN" });
    return json(200, { status: result.status, test: !relay.live });
  };
}
