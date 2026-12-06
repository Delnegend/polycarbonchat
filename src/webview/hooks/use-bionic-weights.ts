import { useEffect } from "react";

import { useStore } from "@/lib/store";

/**
 * Hands the reader's bionic reading weights to the CSS (`index.css`), which is where they are used: `--bionic-text-weight`
 * for the light text and `--bionic-bold-weight` for the bold word starts. The answers and the sample under the
 * sliders both follow them, and they change as a slider is dragged.
 */
export function useBionicWeights(): void {
  const { text, bold } = useStore((s) => s.bionicWeights);
  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty("--bionic-text-weight", String(text));
    style.setProperty("--bionic-bold-weight", String(bold));
  }, [text, bold]);
}
