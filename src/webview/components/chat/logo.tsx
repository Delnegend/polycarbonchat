/** The cairn mark: three balanced stones. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <ellipse cx="24" cy="38" rx="15" ry="5.5" fill="currentColor" fillOpacity="0.9" />
      <ellipse cx="24" cy="25.5" rx="10.5" ry="4.8" fill="currentColor" fillOpacity="0.6" />
      <ellipse cx="24" cy="14.5" rx="6.2" ry="3.9" fill="currentColor" fillOpacity="0.35" />
      <circle cx="24" cy="6.5" r="1.4" fill="currentColor" fillOpacity="0.5" />
    </svg>
  );
}
