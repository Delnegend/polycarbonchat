import { useEffect, useRef } from "react";

import { Spinner } from "@/components/ui/spinner";
import { parseAnsi, stripAnsi } from "@/lib/ansi";
import { cn } from "@/lib/utils";

import { CopyButton } from "./code-block";

export function TerminalView({
  command,
  output,
  running,
  exitCode,
  signal,
  truncated,
}: {
  command?: string;
  output: string;
  /** Earlier output was left out because it was too long to keep. */
  truncated?: boolean;
  running: boolean;
  exitCode?: number | null;
  signal?: string | null;
}) {
  const body = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const el = body.current;
    if (el && running) el.scrollTop = el.scrollHeight;
  }, [output, running]);

  const failed = !running && ((exitCode ?? 0) !== 0 || !!signal);

  return (
    <div className="group/out relative overflow-hidden rounded-lg border bg-layer-1">
      {command && (
        <div className="flex items-center gap-2 border-b py-1.5 pr-1 pl-3 font-mono text-xs">
          <span className="text-faint select-none">$</span>
          <span className="min-w-0 flex-1 break-all whitespace-pre-wrap">{command}</span>
          <CopyButton
            text={command}
            label="Copy command"
            className="text-faint opacity-0 transition-opacity group-hover/out:opacity-100 focus-visible:opacity-100"
          />
        </div>
      )}
      {truncated && (
        <div className="border-b px-3 py-1 text-xs text-faint">Earlier output is not shown.</div>
      )}
      {output ? (
        <>
          <CopyButton
            text={stripAnsi(output)}
            label="Copy output"
            className={cn(
              "absolute right-1 z-10 bg-layer-1 text-faint opacity-0 transition-opacity group-hover/out:opacity-100 focus-visible:opacity-100",
              command ? "top-9" : "top-1",
            )}
          />
          <pre
            ref={body}
            className="max-h-60 overflow-auto px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap break-all select-text"
          >
            {parseAnsi(output).map((segment, index) => (
              <span key={index} className={segment.className} style={{ color: segment.color }}>
                {segment.text}
              </span>
            ))}
          </pre>
        </>
      ) : (
        !running && <div className="px-3 py-2 text-ui text-muted-foreground">No output</div>
      )}
      {(running || failed) && (
        <div className="flex items-center gap-2 border-t px-3 py-1 text-xs text-muted-foreground">
          {running ? (
            <>
              <Spinner className="size-3" /> Running
            </>
          ) : (
            <span className="text-bad">
              {signal ? `Stopped by ${signal}` : `Exited with code ${exitCode}`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
