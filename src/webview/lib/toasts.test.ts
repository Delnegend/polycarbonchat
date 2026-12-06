import { describe, expect, it } from "vite-plus/test";

import { TOAST_EXIT_MS, closeToast, removeToast, type Toast } from "./toasts";

const toasts = (): Toast[] => [
  { id: 1, level: "error", message: "one" },
  { id: 2, level: "info", message: "two" },
];

describe("closeToast", () => {
  it("marks only that toast as closing, and leaves it in the list so it can slide away", () => {
    const next = closeToast(toasts(), 1);
    expect(next.map((t) => [t.id, t.closing ?? false])).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("does not change the list when the toast is already closing or is not there", () => {
    const once = closeToast(toasts(), 1);
    expect(closeToast(once, 1)[0]).toBe(once[0]);
    expect(closeToast(toasts(), 99)).toEqual(toasts());
  });

  it("does not change the toast it was given", () => {
    const before = toasts();
    closeToast(before, 1);
    expect(before).toEqual(toasts());
  });
});

describe("removeToast", () => {
  it("takes out only that toast", () => {
    expect(removeToast(toasts(), 1).map((t) => t.id)).toEqual([2]);
    expect(removeToast(toasts(), 99)).toHaveLength(2);
  });
});

describe("TOAST_EXIT_MS", () => {
  it("outlasts the 200 ms slide, so a toast is never removed before it has finished leaving", () => {
    expect(TOAST_EXIT_MS).toBeGreaterThan(200);
  });
});
