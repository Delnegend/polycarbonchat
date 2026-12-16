import { CircleAlertIcon, InfoIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { useThemeKind } from "@/hooks/use-theme";

/**
 * shadcn's toast (Sonner), set up for the chat: the popover colours and soft shadow, VS Code's light or dark theme,
 * and the same two icons as the rest of the chat uses for a problem and a notice.
 */
function Toaster(props: ToasterProps) {
  const theme = useThemeKind();
  return (
    <Sonner
      theme={theme}
      position="top-center"
      // Below the header, where the toasts have always been.
      offset="3.5rem"
      mobileOffset="3.5rem"
      closeButton
      // All of them stacked in one list, flush on top of each other, not a deck with the older ones hidden
      // behind the newest: an error must be readable.
      expand
      gap={0}
      visibleToasts={4}
      duration={4000}
      icons={{
        error: <CircleAlertIcon className="size-4 text-bad" />,
        info: <InfoIcon className="size-4 text-faint" />,
      }}
      toastOptions={{ classNames: { toast: "shadow-floating text-ui" } }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "0.75rem",
        } as CSSProperties
      }
      {...props}
    />
  );
}

export { Toaster };
