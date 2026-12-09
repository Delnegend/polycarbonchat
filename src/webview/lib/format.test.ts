import { describe, expect, it } from "vite-plus/test";

import { bytesOfBase64, formatBytes, formatCost, formatTook } from "./format";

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

describe("formatCost", () => {
  it("writes the amount in the currency, to the cent", () => {
    expect(formatCost({ amount: 0.4237, currency: "USD" }, "en-US")).toBe("$0.42");
    expect(formatCost({ amount: 12, currency: "USD" }, "en-US")).toBe("$12.00");
  });

  it("says when it is less than a cent instead of showing nothing", () => {
    expect(formatCost({ amount: 0.004, currency: "USD" }, "en-US")).toBe("<$0.01");
  });

  it("shows nothing for no cost, a negative one, or one that is not a number", () => {
    expect(formatCost({ amount: 0, currency: "USD" })).toBe("");
    expect(formatCost({ amount: -1, currency: "USD" })).toBe("");
    expect(formatCost({ amount: Number.NaN, currency: "USD" })).toBe("");
    expect(formatCost({ amount: Number.POSITIVE_INFINITY, currency: "USD" })).toBe("");
  });

  it("does not fail on a currency code this computer does not know", () => {
    expect(formatCost({ amount: 1.5, currency: "not-a-currency" }, "en-US")).toBe(
      "1.50 not-a-currency",
    );
  });
});
