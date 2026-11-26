// 2026-11-26 16:36 +03: Zitadel handler tests, Boss 2231, job 136
/*
FILE:      tests/zitadel.test.ts
CREATED:   2026-11-26 16:36 +03
TASK:      job 136 (Zitadel HTTP SMS provider)
AUTHOR:    M Alhassoun
WHAT:      Zitadel handler tests: ZITADEL-Signature verification (two vectors made by Zitadel's own Go code from
           pkg/actions/signing.go), the payload from user_phone.go, reply statuses, no code in logs.
WHY:       A forged or stale post must never send an SMS. No network: the kwtSMS client is a fake.
*/
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createZitadelHandler, verifyZitadelSignature } from "../src/zitadel";
import { fake, spyConsole } from "./helpers";

const KEY = "98KmsU67";
let con: ReturnType<typeof spyConsole>;
beforeEach(() => {
  con = spyConsole();
});
afterEach(() => vi.restoreAllMocks());

// What internal/notification/types/user_phone.go posts (serializableData: contextInfo, templateData, args)
const payload = (phone = "+96550000000", text = "Your code is 482915") =>
  JSON.stringify({
    contextInfo: { recipientPhoneNumber: phone, eventType: "user.human.phone.code.added", provider: { id: "1" } },
    templateData: { text },
    args: { code: "482915" },
  });

// Vectors computed by the Go code of pkg/actions/signing.go (ComputeSignatureHeader), key 98KmsU67, t=1790000000
const GO_BODY_1 =
  '{"contextInfo":{"recipientPhoneNumber":"+96550000000","eventType":"user.human.phone.code.added"},"templateData":{"text":"Your code is 482915"},"args":{"code":"482915"}}';
const GO_SIG_1 = "t=1790000000,v1=f6cd562da98475d10495c4afbef4479176888b57b9bfe508f3f3d16179af2dbe";
const GO_BODY_2 = '{"templateData":{"text":"رمز 123 ا"}}';
const GO_SIG_2 = "t=1790000000,v1=01a31b0f9a421eb7c1a681c82287a234184dc7f4cdee09817610c77776bc86a5";
const GO_NOW = 1790000100_000;

// Same algorithm as Zitadel: HMAC-SHA256(key, "<t>.<body>"), header "t=<t>,v1=<hex>"
function header(raw: string, key = KEY, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", key).update(`${t}.${raw}`).digest("hex")}`;
}

function req(raw: string, sig: string | null = header(raw), method = "POST") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (sig !== null) headers["ZITADEL-Signature"] = sig;
  return new Request("https://example.test/zitadel", { method, headers, body: method === "GET" ? undefined : raw });
}

function make(live = true, result: Record<string, unknown> = { result: "OK", msgId: "abc123" }) {
  const f = fake(result as never);
  const handler = createZitadelHandler({ signingKey: KEY, kwtsms: { client: f.client, live, senderId: "MYSENDER" } });
  return { handler, sent: f.sent };
}

describe("verifyZitadelSignature", () => {
  it("accepts the Go vectors (ASCII and Arabic body)", async () => {
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1, KEY, 300, GO_NOW)).toBe(true);
    expect(await verifyZitadelSignature(GO_BODY_2, GO_SIG_2, KEY, 300, GO_NOW)).toBe(true);
  });

  it("our test helper makes the same header as Go", () => {
    expect(header(GO_BODY_1, KEY, 1790000000)).toBe(GO_SIG_1);
    expect(header(GO_BODY_2, KEY, 1790000000)).toBe(GO_SIG_2);
  });

  it("rejects a changed body, a wrong key, a missing or malformed header", async () => {
    expect(await verifyZitadelSignature(GO_BODY_1 + " ", GO_SIG_1, KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1, "otherkey1", 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, null, KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, "", KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, "garbage", KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, "t=1790000000", KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1.replace("t=1790000000", "t=abc"), KEY, 300, GO_NOW)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1.replace("t=1790000000", "t=1790000001"), KEY, 300, GO_NOW)).toBe(false);
  });

  it("enforces the 300 s tolerance", async () => {
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1, KEY, 300, 1790000300_000)).toBe(true);
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1, KEY, 300, 1790000301_000)).toBe(false);
    expect(await verifyZitadelSignature(GO_BODY_1, GO_SIG_1, KEY, 300, 1789999600_000)).toBe(false);
  });

  it("accepts a header with several v1 values when one matches; skips non-hex v1", async () => {
    const hex = GO_SIG_1.split("v1=")[1];
    expect(await verifyZitadelSignature(GO_BODY_1, `t=1790000000,v1=${"00".repeat(32)},v1=${hex}`, KEY, 300, GO_NOW)).toBe(true);
    expect(await verifyZitadelSignature(GO_BODY_1, `t=1790000000,v1=zz,v1=${hex}`, KEY, 300, GO_NOW)).toBe(true);
    expect(await verifyZitadelSignature(GO_BODY_1, "t=1790000000,v1=zz", KEY, 300, GO_NOW)).toBe(false);
  });
});

describe("zitadel handler", () => {
  it("sends the text to the number without +, answers 200", async () => {
    const { handler, sent } = make();
    const res = await handler(req(payload()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "sent", test: false });
    expect(sent).toEqual([{ mobile: "96550000000", message: "Your code is 482915" }]);
  });

  it("sends an Arabic text", async () => {
    const { handler, sent } = make();
    await handler(req(payload("+96550000000", "رمز التحقق 482915")));
    expect(sent[0]?.message).toBe("رمز التحقق 482915");
  });

  it("bad, missing or stale signature: 401 and nothing sent", async () => {
    const { handler, sent } = make();
    const raw = payload();
    expect((await handler(req(raw, null))).status).toBe(401);
    expect((await handler(req(raw, header(raw, "wrongkey1")))).status).toBe(401);
    expect((await handler(req(raw, header(raw, KEY, Math.floor(Date.now() / 1000) - 400)))).status).toBe(401);
    expect((await handler(req(raw, header(raw + " ")))).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it("GET: 405; signed non-JSON: 400", async () => {
    const { handler } = make();
    expect((await handler(req("", null, "GET"))).status).toBe(405);
    expect((await handler(req("not json"))).status).toBe(400);
  });

  it("a retry of the same message is not sent twice", async () => {
    const { handler, sent } = make();
    await handler(req(payload()));
    const res = await handler(req(payload()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "duplicate" });
    expect(sent).toHaveLength(1);
  });

  it("number outside allowed countries, missing number or text: 200 refused, nothing sent", async () => {
    const { handler, sent } = make();
    const a = await handler(req(payload("+447549293826")));
    expect(a.status).toBe(200);
    expect(await a.json()).toEqual({ status: "refused", reason: "COUNTRY_NOT_ALLOWED" });
    expect((await handler(req('{"templateData":{"text":"x"}}'))).status).toBe(200);
    expect((await handler(req(payload("+96550000000", "")))).status).toBe(200);
    expect(sent).toHaveLength(0);
  });

  it("kwtSMS ERR code: 200 with the code, so Zitadel does not retry", async () => {
    const { handler } = make(true, { result: "ERROR", code: "ERR010" });
    const res = await handler(req(payload()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "failed", code: "ERR010" });
  });

  it("kwtSMS not reachable: 503 so Zitadel retries", async () => {
    const { handler } = make(true, { result: "ERROR", code: "NOT_SENT" });
    expect((await handler(req(payload()))).status).toBe(503);
  });

  it("test mode answers 200 with test: true", async () => {
    const { handler } = make(false);
    expect(await (await handler(req(payload()))).json()).toEqual({ status: "sent", test: true });
  });

  it("short or missing key refused at start; the code never reaches the logs", async () => {
    expect(() => createZitadelHandler({ signingKey: "short", kwtsms: {} })).toThrow(/8/);
    expect(() => createZitadelHandler({ signingKey: "", kwtsms: {} })).toThrow(/signingKey/);
    const { handler } = make(true, { result: "ERROR", code: "ERR010" });
    await handler(req(payload()));
    expect(con.all()).not.toContain("482915");
    expect(con.all()).not.toContain("96550000000");
  });
});
