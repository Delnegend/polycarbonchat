import * as React from "react"
import { cn } from "cn"
import { Slider as SliderPrimitive } from "radix-ui"

import { notchPositions } from "@/lib/notches"

/**
 * The slider used everywhere in the chat. With `notches`, a dot marks every value it can stop on, so it is clear
 * where it will land. They are set in by half the handle so they line up with where the handle's centre stops.
 */
function Slider({
  className,
  notches = false,
  "aria-label": label,
  "aria-valuetext": valueText,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { notches?: boolean }) {
  const marks = notches ? notchPositions(props.min ?? 0, props.max ?? 100, props.step ?? 1) : []
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "relative flex h-5 w-full touch-none items-center select-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    >
      {marks.length > 0 && (
        <div
          data-slot="slider-notches"
          aria-hidden
          className="pointer-events-none absolute inset-x-[7px] top-1/2 h-0"
        >
          {marks.map((left) => (
            <span
              key={left}
              className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/30"
              style={{ left: `${left}%` }}
            />
          ))}
        </div>
      )}
      <SliderPrimitive.Track
        data-slot="slider-track"
        className="relative h-1 w-full grow overflow-hidden rounded-full bg-foreground/15"
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className="absolute h-full bg-foreground/60"
        />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        data-slot="slider-thumb"
        className="block size-3.5 shrink-0 rounded-full border border-foreground/30 bg-background shadow-raised transition-[box-shadow] outline-none hover:border-foreground/50 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
      />
    </SliderPrimitive.Root>
  )
}

export { Slider }
