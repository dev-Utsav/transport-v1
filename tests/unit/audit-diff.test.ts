import { describe, expect, it } from "vitest";

import { auditDiff } from "@/lib/audit-diff";

describe("auditDiff: the change history stores only what changed, never a secret", () => {
  it("keeps only the fields that changed, old and new", () => {
    expect(
      auditDiff(
        { id: 3, toPlace: "Pune", status: "loading", note: "" },
        { id: 3, toPlace: "Nashik", status: "loading", note: "" },
      ),
    ).toEqual({ before: { toPlace: "Pune" }, after: { toPlace: "Nashik" } });
  });

  it("shows a field that appears or disappears as null on the other side", () => {
    expect(auditDiff({ name: "A" }, { name: "A", roles: ["office"] })).toEqual({
      before: { roles: null },
      after: { roles: ["office"] },
    });
  });

  it("stores a new record whole, without secrets or createdAt", () => {
    const at = new Date("2026-11-29T05:00:00Z");
    expect(
      auditDiff(null, { id: 1, login: "neha", passwordHash: "scrypt$x", sessionVersion: 2, createdAt: at }),
    ).toEqual({ before: null, after: { id: 1, login: "neha" } });
  });

  it("never stores a password hash, photo bytes or session version on an update", () => {
    const out = auditDiff(
      { login: "neha", passwordHash: "scrypt$old", sessionVersion: 1, data: new Uint8Array([1]) },
      { login: "neha2", passwordHash: "scrypt$new", sessionVersion: 2, data: new Uint8Array([2]) },
    );
    expect(out).toEqual({ before: { login: "neha" }, after: { login: "neha2" } });
    expect(JSON.stringify(out)).not.toMatch(/scrypt/);
  });

  it("compares dates by time and stores them as text", () => {
    const a = new Date("2026-11-01T00:00:00Z");
    expect(auditDiff({ at: a }, { at: new Date(a.getTime()) })).toEqual({ before: {}, after: {} });
    expect(auditDiff({ at: a }, { at: new Date("2026-11-02T00:00:00Z") })).toEqual({
      before: { at: "2026-11-01T00:00:00.000Z" },
      after: { at: "2026-11-02T00:00:00.000Z" },
    });
  });

  it("marks other binary values instead of storing them", () => {
    expect(auditDiff(null, { photo: Buffer.from("jpeg") })).toEqual({
      before: null,
      after: { photo: "[binary]" },
    });
  });

  it("nothing changed: empty on both sides", () => {
    expect(auditDiff({ status: "loaded" }, { status: "loaded" })).toEqual({ before: {}, after: {} });
  });

  it("a cancelled record keeps what it was", () => {
    expect(auditDiff({ id: 9, amount: 50000 }, null)).toEqual({
      before: { id: 9, amount: 50000 },
      after: null,
    });
  });

  it("a plain value is wrapped so the row stays an object", () => {
    expect(auditDiff(null, "reset")).toEqual({ before: null, after: { value: "reset" } });
  });
});
