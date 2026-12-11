import { Slider } from "@/components/ui/slider";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { VERBOSITY_SCALE, detailPresets, isDetailPreset } from "@shared/detail";

const LAST = VERBOSITY_SCALE.length - 1;

/**
 * How much of the agent's work the chat shows, as a slider from "Messages only" to "Everything". The chat follows
 * the slider while it is dragged, and the choice is saved when it is let go.
 */
export function VerbosityControl() {
  const level = useStore((s) => s.detail);
  const index = Math.max(0, VERBOSITY_SCALE.indexOf(level));
  const current = detailPresets[level];

  const choose = (i: number) => {
    const next = VERBOSITY_SCALE[Math.min(LAST, Math.max(0, i))];
    if (next && isDetailPreset(next)) actions.previewDetail(next);
  };

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-faint">Verbosity</span>
        <span className="text-ui font-medium">{current.label}</span>
      </div>
      <Slider
        notches
        aria-label="Verbosity"
        aria-valuetext={current.label}
        min={0}
        max={LAST}
        step={1}
        value={[index]}
        onValueChange={([i]) => choose(i ?? index)}
        onValueCommit={([i]) => {
          const next = VERBOSITY_SCALE[i ?? index];
          if (next) actions.setDetail(next);
        }}
      />
      <div className="flex justify-between text-[11px] text-faint">
        <span>Less</span>
        <span>More</span>
      </div>
      {/* All the descriptions share one cell and only the current one shows, so the control is as tall as the
          longest and the settings do not change size as the slider moves. */}
      <div className="grid text-xs text-muted-foreground">
        {VERBOSITY_SCALE.map((id) => (
          <p
            key={id}
            aria-hidden={id !== level}
            className={cn("col-start-1 row-start-1", id !== level && "invisible")}
          >
            {detailPresets[id].description}
          </p>
        ))}
      </div>
    </div>
  );
}
