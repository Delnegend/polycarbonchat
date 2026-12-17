import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { bridge } from "@/lib/bridge";

type ResultType = "agent-settings/result" | "mcp-settings/result";

/**
 * Sends changes to the host one at a time and follows the answer, for a settings panel. Asking while an earlier change
 * is still waiting does nothing. `onResult` runs when the host answers, after `busy` and `error` are updated.
 */
export function useSettingsRequest<Change extends { kind: string }>({
  resultType,
  send,
  onResult,
}: {
  resultType: ResultType;
  send: (requestId: string, change: Change) => void;
  onResult: (answer: { kind: Change["kind"]; saved: boolean }) => void;
}) {
  const request = useRef<{ id: string; kind: Change["kind"] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: Change["kind"]; message: string } | null>(null);
  const answered = useEffectEvent(onResult);

  useEffect(
    () =>
      bridge.listen((message) => {
        const pending = request.current;
        if (message.type !== "agent-settings/result" && message.type !== "mcp-settings/result") {
          return;
        }
        if (message.type !== resultType || message.requestId !== pending?.id) return;
        request.current = null;
        setBusy(false);
        setError(message.error ? { kind: pending.kind, message: message.error } : null);
        answered({ kind: pending.kind, saved: message.saved });
      }),
    [resultType],
  );

  return {
    busy,
    error,
    setError,
    /** Whether a change is still waiting for its answer. */
    waiting: () => request.current !== null,
    change: (change: Change) => {
      if (request.current) return;
      const requestId = crypto.randomUUID();
      request.current = { id: requestId, kind: change.kind };
      setBusy(true);
      setError(null);
      send(requestId, change);
    },
  };
}

/** What is wrong with the setting as written in settings.json, with a way to open it. */
export function SettingsProblems({
  name,
  problems,
  openJson,
}: {
  /** What the setting is called here, such as "Agent". */
  name: string;
  problems: readonly string[];
  openJson: "agent-settings/open-json" | "mcp-settings/open-json";
}) {
  return (
    <section
      aria-label={`${name} settings problems`}
      className="rounded-lg border bg-layer-1 px-3.5 py-3"
    >
      <h3 className="text-sm font-semibold">{name} settings to fix</h3>
      <ul className="my-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
        {problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => bridge.post({ type: openJson })}
      >
        Open settings JSON
      </Button>
    </section>
  );
}
