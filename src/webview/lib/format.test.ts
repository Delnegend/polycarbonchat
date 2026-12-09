import { describe, expect, it } from "vite-plus/test";

import { bytesOfBase64, formatBytes, formatTook } from "./format";

describe("formatTook", () => {
  it("gives seconds, then minutes and seconds", () => {
    expect(formatTook(12_000)).toBe("Took 12s");
    expect(formatTook(59_400)).toBe("Took 59s");
    expect(formatTook(134_000)).toBe("Took 2m 14s");
    expect(formatTook(3_600_000)).toBe("Took 60m 0s");
  });

  it("does not claim a task took 0 seconds", () => {
    expect(formatTook(0)).toBe("Took <1s");
    expect(formatTook(400)).toBe("Took <1s");
    expect(formatTook(999)).toBe("Took <1s");
    expect(formatTook(1000)).toBe("Took 1s");
  });
});

describe("formatBytes", () => {
  it("uses bytes, KB and MB, with one decimal only for MB", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(363)).toBe("363 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(820 * 1024)).toBe("820 KB");
    expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });
});

describe("bytesOfBase64", () => {
  it("counts the bytes the text stands for, padding included", () => {
    expect(bytesOfBase64("")).toBe(0);
    expect(bytesOfBase64(btoa("a"))).toBe(1); // "YQ=="
    expect(bytesOfBase64(btoa("ab"))).toBe(2); // "YWI="
    expect(bytesOfBase64(btoa("abc"))).toBe(3); // "YWJj"
    expect(bytesOfBase64(btoa("x".repeat(1000)))).toBe(1000);
  });
});
