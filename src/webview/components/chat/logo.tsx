const BUBBLE =
  "M38 28 H90 Q108 28 108 46 V68 Q108 86 90 86 H70 L54 106 V86 H38 Q20 86 20 68 V46 Q20 28 38 28 Z";

/**
 * The mark: a speech bubble that is a cross-section of twin-wall polycarbonate sheet, two skins joined by two ribs.
 * It is drawn in the text colour, so it follows whatever theme the editor has. The master drawing, in colour, is
 * `design/logo/icon.svg`.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="12 15 104 104" fill="none" className={className} aria-hidden="true">
      <path d={BUBBLE} fill="currentColor" fillOpacity="0.12" />
      <g stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" opacity="0.6">
        <line x1="49.33" y1="31" x2="49.33" y2="83" />
        <line x1="78.67" y1="31" x2="78.67" y2="83" />
      </g>
      <path d={BUBBLE} stroke="currentColor" strokeWidth="5.4" strokeLinejoin="round" />
    </svg>
  );
}
