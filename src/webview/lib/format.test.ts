import { describe, expect, it } from "vite-plus/test";

import { formatTook } from "./format";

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
