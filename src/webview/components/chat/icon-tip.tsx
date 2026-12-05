import { useRef, useState, type ReactNode, type RefObject } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/**
 * Closing a menu hands focus back to its button, and focus alone would pop the button's tooltip open.
 * Pass `guard` to IconTip and `onCloseAutoFocus` to the menu's content to ignore that one focus.
 */
export function useTipGuard() {
  const guard = useRef(false);
  return {
    guard,
    onCloseAutoFocus: () => {
      guard.current = true;
      setTimeout(() => (guard.current = false), 600);
    },
  };
}

export function IconTip({
  label,
  children,
  guard,
}: {
  label: string;
  children: ReactNode;
  guard?: RefObject<boolean>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => {
        if (next && guard?.current) return;
        setOpen(next);
      }}
    >
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
