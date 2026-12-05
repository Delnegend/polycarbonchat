import { useSyncExternalStore } from "react";

/** True when the page is narrower than `width` px, so there is no room to open menus sideways. */
export function useNarrow(width: number): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("resize", notify);
      return () => window.removeEventListener("resize", notify);
    },
    () => window.innerWidth < width,
  );
}
