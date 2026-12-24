import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/adapters/crypto";

describe("token crypto", () => {
  const key = randomBytes(32).toString("base64");

  it("round-trips and uses a fresh IV each time", () => {
    const a = encrypt("refresh-token", key);
    const b = encrypt("refresh-token", key);
    expect(a).not.toBe(b);
    expect(decrypt(a, key)).toBe("refresh-token");
  });

  it("rejects tampering and wrong keys", () => {
    const ct = encrypt("refresh-token", key);
    const other = randomBytes(32).toString("base64");
    expect(() => decrypt(ct, other)).toThrow();
    const buf = Buffer.from(ct, "base64");
    buf[buf.length - 1] = (buf[buf.length - 1] ?? 0) ^ 1;
    expect(() => decrypt(buf.toString("base64"), key)).toThrow();
  });

  it("rejects a key of the wrong size", () => {
    expect(() => encrypt("x", Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
  });
});
