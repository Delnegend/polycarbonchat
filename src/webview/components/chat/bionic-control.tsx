import { Slider } from "@/components/ui/slider";
import { bionize } from "@/lib/bionic";
import { actions, useStore } from "@/lib/store";
import {
  BIONIC_SCALE,
  WEIGHT_SCALE,
  bionicLabel,
  scaleIndex,
  weightIndex,
  weightName,
  type BionicWeights,
} from "@shared/bionic";

const LAST = BIONIC_SCALE.length - 1;
const SAMPLE = "Reading guides your eyes through every word.";

/**
 * Bionic reading as a slider, like the Verbosity one: from off, then the share of each word that is bold. The
 * chat follows the slider while it is dragged, and the choice is saved when it is let go. A line of sample text
 * shows what the current choices look like, in the same weights the chat uses.
 */
export function BionicControl() {
  const bionic = useStore((s) => s.bionic);
  const index = scaleIndex(bionic);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-faint">Bionic reading</span>
        <span className="text-ui font-medium">{bionicLabel(BIONIC_SCALE[index] ?? 0)}</span>
      </div>
      <div className="relative">
        {/* A dot for each stop, inset by half the handle so they line up with where it stops. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-[7px] top-1/2 h-0">
          {BIONIC_SCALE.map((stop, i) => (
            <span
              key={stop}
              className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/30"
              style={{ left: `${(i / LAST) * 100}%` }}
            />
          ))}
        </div>
        <Slider
          aria-label="Bionic reading"
          min={0}
          max={LAST}
          step={1}
          value={[index]}
          onValueChange={([i]) => actions.previewBionic(BIONIC_SCALE[i ?? index] ?? 0)}
          onValueCommit={([i]) => actions.setBionic(BIONIC_SCALE[i ?? index] ?? 0)}
        />
      </div>
      <div className="flex justify-between text-[11px] text-faint">
        <span>Off</span>
        <span>More bold</span>
      </div>
      <p className="bionic-text text-xs text-muted-foreground" aria-hidden>
        {bionize(SAMPLE, BIONIC_SCALE[index] ?? 0).map((piece, i) =>
          piece.bold ? (
            <span key={i} className="bionic">
              {piece.text}
            </span>
          ) : (
            piece.text
          ),
        )}
      </p>
    </div>
  );
}

const WEIGHT_LABEL: Record<keyof BionicWeights, string> = {
  text: "Text weight",
  bold: "Bold weight",
};

/** One of the two font weights of bionic reading, as a slider from 100 (thinnest) to 900. The menu hides it while bionic reading is off, because it does nothing then. */
export function BionicWeightControl({ kind }: { kind: keyof BionicWeights }) {
  const weights = useStore((s) => s.bionicWeights);
  const index = weightIndex(weights[kind]);
  const at = (i: number | undefined): BionicWeights => ({
    ...weights,
    [kind]: WEIGHT_SCALE[i ?? index] ?? weights[kind],
  });

  return (
    <div className="flex w-full flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-faint">{WEIGHT_LABEL[kind]}</span>
        <span className="text-ui font-medium">{weightName(weights[kind])}</span>
      </div>
      <Slider
        aria-label={WEIGHT_LABEL[kind]}
        min={0}
        max={WEIGHT_SCALE.length - 1}
        step={1}
        value={[index]}
        onValueChange={([i]) => actions.previewBionicWeights(at(i))}
        onValueCommit={([i]) => actions.setBionicWeights(at(i))}
      />
    </div>
  );
}
