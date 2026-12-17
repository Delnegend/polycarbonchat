import { expect, it } from "vite-plus/test";

import { streamedWarning } from "./warning";

it("takes a short reply that opens with a warning sign, and drops the sign", () => {
  expect(streamedWarning("⚠ Individual quota reached. Resets in 59h34m36s.")).toBe(
    "Individual quota reached. Resets in 59h34m36s.",
  );
  expect(streamedWarning("  ⚠️Rate limited\n")).toBe("Rate limited");
});

it("leaves every other reply alone", () => {
  expect(streamedWarning("Quota reached")).toBeNull();
  expect(streamedWarning("Done. ⚠ one caveat")).toBeNull();
  expect(streamedWarning("⚠")).toBeNull();
  expect(streamedWarning("⚠ Careful:\n\nfirst point\nsecond point")).toBeNull();
  expect(streamedWarning(`⚠ ${"long ".repeat(100)}`)).toBeNull();
});
