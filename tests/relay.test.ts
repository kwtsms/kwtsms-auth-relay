/*
FILE:      tests/relay.test.ts
CREATED:   2026-11-16 01:52 +03
TASK:      int-clerk int-neon
AUTHOR:    M Alhassoun
WHAT:      Shared send path tests: test-mode warning, live-mode checks, allowlist, cooldown, hourly cap, store, timeout, express adapter.
WHY:       These rules protect credits and the user's number; they must behave the same for Clerk and Neon.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRelay, memoryStore, fillTemplate } from "../src/relay";
import { toExpress } from "../src/express";
import { fake, spyConsole } from "./helpers";
import { createClerkHandler } from "../src/clerk";
import { clerkRequest, clerkSms, svixSecret } from "./helpers";

let con: ReturnType<typeof spyConsole>;
beforeEach(() => {
  con = spyConsole();
});
afterEach(() => vi.restoreAllMocks());

describe("modes", () => {
  it("test mode warns at startup and when the allowlist is the default", () => {
    createRelay({ kwtsms: { client: fake().client } });
    expect(con.warns()).toContain("test mode");
    expect(con.warns()).toContain("allowedCountries");
  });
  it("no allowlist warning when set; no test-mode warning when live", () => {
    createRelay({ kwtsms: { live: true, senderId: "MyShop", client: fake().client }, allowedCountries: ["965"] });
    expect(con.warns()).toBe("[]");
  });
  it("live refuses the shared sender id and missing credentials", () => {
    expect(() => createRelay({ kwtsms: { live: true, client: fake().client } })).toThrow(/senderId/);
    expect(() => createRelay({ kwtsms: { live: true, senderId: "KWT-SMS", client: fake().client } })).toThrow(/senderId/);
    expect(() => createRelay({ kwtsms: { live: true, senderId: "MyShop" } })).toThrow(/username/);
  });
});

describe("limits", () => {
  const relay = (extra = {}) => {
    const f = fake();
    return { ...f, r: createRelay({ kwtsms: { client: f.client }, ...extra }) };
  };
  it("allowlist refusal never reaches the client", async () => {
    const { r, sent } = relay();
    expect(await r.send({ phone: "+14155550123", message: "hi 1234" })).toEqual({ status: "refused", reason: "COUNTRY_NOT_ALLOWED" });
    expect(sent).toHaveLength(0);
  });
  it("per-number cap of 5 per hour (cooldown off), other numbers unaffected", async () => {
    const { r, sent } = relay({ cooldownSeconds: 0 });
    for (let i = 0; i < 5; i++) expect((await r.send({ phone: "96551234567", message: "m" + i })).status).toBe("sent");
    expect(await r.send({ phone: "96551234567", message: "m5" })).toEqual({ status: "refused", reason: "RATE_LIMIT" });
    expect((await r.send({ phone: "96551234568", message: "m" })).status).toBe("sent");
    expect(sent).toHaveLength(6);
  });
  it("cooldown blocks a second send inside the window", async () => {
    const { r, sent } = relay({ cooldownSeconds: 60 });
    expect((await r.send({ phone: "96551234567", message: "a" })).status).toBe("sent");
    expect(await r.send({ phone: "96551234567", message: "b" })).toEqual({ status: "refused", reason: "COOLDOWN" });
    expect(sent).toHaveLength(1);
  });
  it("parallel requests for one number send one message", async () => {
    const { r, sent } = relay();
    const all = await Promise.all(Array.from({ length: 10 }, () => r.send({ phone: "+96551234567", message: "x" })));
    expect(sent).toHaveLength(1);
    expect(all.filter((x) => x.status === "sent")).toHaveLength(1);
  });
  it("parallel requests cannot pass the hourly cap", async () => {
    const { r, sent } = relay({ cooldownSeconds: 0, maxPerHour: 3 });
    await Promise.all(Array.from({ length: 10 }, () => r.send({ phone: "+96551234567", message: "x" })));
    expect(sent).toHaveLength(3);
  });
  it("the same event delivered in parallel is sent once", async () => {
    const { r, sent } = relay({ cooldownSeconds: 0, maxPerHour: 0 });
    const all = await Promise.all(Array.from({ length: 5 }, () => r.send({ phone: "+96551234567", message: "x", eventKey: "e1" })));
    expect(sent).toHaveLength(1);
    expect(all.filter((x) => x.status === "duplicate")).toHaveLength(4);
  });
  it("a custom store is used for dedupe", async () => {
    const store = memoryStore();
    const f = fake();
    const a = createRelay({ kwtsms: { client: f.client }, store, cooldownSeconds: 0 });
    const b = createRelay({ kwtsms: { client: f.client }, store, cooldownSeconds: 0 });
    expect((await a.send({ phone: "96551234567", message: "a", eventKey: "e1" })).status).toBe("sent");
    expect((await b.send({ phone: "96551234567", message: "a", eventKey: "e1" })).status).toBe("duplicate");
  });
  /** Answers late, like a store on the network. */
  function sharedStore() {
    const m = memoryStore();
    const wait = () => new Promise((r) => setTimeout(r, Math.random() * 5));
    return {
      get: async (k: string) => (await wait(), m.get(k)),
      set: async (k: string, v: string, ttl: number) => (await wait(), m.set(k, v, ttl)),
      delete: async (k: string) => (await wait(), m.delete!(k)),
      add: async (k: string, ttl: number) => (await wait(), m.add!(k, ttl)),
    };
  }
  const burst = async (extra: object, eventKey?: string) => {
    const f = fake();
    const store = sharedStore();
    const servers = [1, 2, 3].map(() => createRelay({ kwtsms: { client: f.client }, store, ...extra }));
    await Promise.all(Array.from({ length: 30 }, (_, i) => servers[i % 3].send({ phone: "+96551234567", message: "x", eventKey })));
    return f.sent.length;
  };
  it("several servers with one store keep the cooldown, the cap and the dedupe", async () => {
    expect(await burst({})).toBe(1);
    expect(await burst({ cooldownSeconds: 0, maxPerHour: 4 })).toBe(4);
    expect(await burst({ cooldownSeconds: 0, maxPerHour: 0 }, "e1")).toBe(1);
  });
  it("a store without add still limits inside one process", async () => {
    const { get, set } = sharedStore();
    const { r, sent } = relay({ store: { get, set }, cooldownSeconds: 0, maxPerHour: 3 });
    await Promise.all(Array.from({ length: 10 }, () => r.send({ phone: "+96551234567", message: "x" })));
    expect(sent).toHaveLength(3);
  });
  it("a broken store stops the send and does not show its error", async () => {
    const onError = vi.fn();
    const bad = () => Promise.reject(new Error("SET cd:96551234567"));
    const { r, sent } = relay({ store: { get: bad, set: bad, add: bad }, onError });
    expect(await r.send({ phone: "+96551234567", message: "x", eventKey: "e1" })).toEqual({ status: "not_sent" });
    expect(sent).toHaveLength(0);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "STORE_FAILED" }));
    expect(JSON.stringify(onError.mock.calls)).not.toContain("96551234567");
  });
  it("a refusal frees the event id, a request that never left frees everything", async () => {
    let n = 0;
    const f = fake(async () => (++n === 1 ? { result: "ERROR", code: "NOT_SENT" } : { result: "OK" }));
    const r = createRelay({ kwtsms: { client: f.client }, maxPerHour: 1 });
    const send = (eventKey: string) => r.send({ phone: "+96551234567", message: "x", eventKey });
    expect((await send("a")).status).toBe("not_sent");
    expect((await send("a")).status).toBe("sent");
    expect(await send("b")).toEqual({ status: "refused", reason: "COOLDOWN" });
    expect(await send("b")).toEqual({ status: "refused", reason: "COOLDOWN" });
    expect((await send("a")).status).toBe("duplicate");
  });
  it("a send older than one hour leaves the cap", async () => {
    vi.useFakeTimers();
    try {
      const { r, sent } = relay({ maxPerHour: 2 });
      for (let i = 0; i < 4; i++) {
        await r.send({ phone: "+96551234567", message: "x" });
        vi.advanceTimersByTime(40 * 60 * 1000);
      }
      expect(sent).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });
  it("limits that are not a number are refused at construction", () => {
    for (const k of ["cooldownSeconds", "maxPerHour", "sendTimeoutMs"]) {
      for (const bad of [NaN, Infinity, -1]) expect(() => relay({ [k]: bad })).toThrow(k);
    }
  });
  it("an async onError that rejects does not leave an unhandled rejection", async () => {
    const seen = vi.fn();
    process.on("unhandledRejection", seen);
    try {
      const f = fake({ result: "ERROR", code: "ERR010" });
      const r = createRelay({ kwtsms: { client: f.client }, onError: async () => Promise.reject(new Error("hook")) });
      expect((await r.send({ phone: "+96551234567", message: "x" })).status).toBe("failed");
      await new Promise((ok) => setTimeout(ok, 20));
      expect(seen).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", seen);
    }
  });
  it("a hung kwtSMS call is answered as sent-unknown (failed TIMEOUT), not 503", async () => {
    const hung = { send: () => new Promise<never>(() => {}) };
    const r = createRelay({ kwtsms: { client: hung }, sendTimeoutMs: 20 });
    expect(await r.send({ phone: "96551234567", message: "a" })).toEqual({ status: "failed", code: "TIMEOUT" });
  });
  it("a throwing client counts as not sent", async () => {
    const r = createRelay({ kwtsms: { client: { send: async () => { throw new Error("boom"); } } } });
    expect((await r.send({ phone: "96551234567", message: "a" })).status).toBe("not_sent");
  });
  it("fillTemplate leaves nothing behind for unknown names", () => {
    expect(fillTemplate("{a}-{b}-{c}", { a: 1, b: undefined })).toBe("1--");
  });
});

describe("express adapter", () => {
  function res() {
    const o = { code: 0, body: "", status(c: number) { o.code = c; return o; }, setHeader() {}, send(b: string) { o.body = b; } };
    return o;
  }
  it("passes a raw Buffer body through to the handler and writes the status", async () => {
    const f = fake();
    const h = createClerkHandler({ kwtsms: { client: f.client }, signingSecret: svixSecret });
    const signed = clerkRequest(clerkSms());
    const body = Buffer.from(await signed.text());
    const headers: Record<string, string> = {};
    signed.headers.forEach((v, k) => (headers[k] = v));
    const o = res();
    await toExpress(h)({ method: "POST", url: "/api/clerk", headers: { ...headers, host: "app.example" }, body }, o);
    expect(o.code).toBe(200);
    expect(f.sent).toHaveLength(1);
  });
  it("500 with a log line when the body was already parsed", async () => {
    const h = createClerkHandler({ kwtsms: { client: fake().client }, signingSecret: svixSecret });
    const o = res();
    await toExpress(h)({ method: "POST", url: "/", headers: {}, body: { type: "sms.created" } }, o);
    expect(o.code).toBe(500);
    expect(con.all()).toContain("express.raw");
  });
});
