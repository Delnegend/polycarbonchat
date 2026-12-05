import { useEffect, useState } from "react";

import { renderMath, type MathResult } from "@/lib/math";

/**
 * A formula, drawn by KaTeX once it has loaded. Until then (and if the formula cannot be read) the source is
 * shown, so nothing is ever lost.
 */
export function Math({ tex, display }: { tex: string; display: boolean }) {
  const [done, setDone] = useState<{ tex: string; display: boolean; result: MathResult } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    void renderMath(tex, display).then((result) => {
      if (!cancelled) setDone({ tex, display, result });
    });
    return () => {
      cancelled = true;
    };
  }, [tex, display]);

  const result = done?.tex === tex && done.display === display ? done.result : null;

  if (result && "html" in result) {
    return display ? (
      <div
        className="math-display my-3 overflow-x-auto overflow-y-hidden"
        dangerouslySetInnerHTML={{ __html: result.html }}
      />
    ) : (
      <span dangerouslySetInnerHTML={{ __html: result.html }} />
    );
  }

  const failed = result && "error" in result ? result.error : null;
  return display ? (
    <div className="my-3">
      <pre className="overflow-x-auto rounded-lg border bg-layer-1 px-3 py-2 font-mono text-xs">
        {tex}
      </pre>
      {failed && <p className="mt-1 text-xs text-bad">Could not draw this formula: {failed}</p>}
    </div>
  ) : (
    <code title={failed ?? undefined} className={failed ? "text-bad" : undefined}>
      {tex}
    </code>
  );
}
