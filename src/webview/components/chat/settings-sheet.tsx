import {
  BellIcon,
  GlobeIcon,
  MessagesSquareIcon,
  SettingsIcon,
  Volume2Icon,
  type LucideIcon,
} from "lucide-react";
import { Tabs } from "radix-ui";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { AgentSettingsPanel } from "./agent-settings";
import { BionicControl, BionicWeightControl } from "./bionic-control";
import { IconTip, useTipGuard } from "./icon-tip";
import { McpSettingsPanel } from "./mcp-settings";
import { VerbosityControl } from "./verbosity-control";

const TAB =
  "cursor-pointer rounded-md px-3 py-1.5 text-ui font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:text-foreground motion-reduce:transition-none";
const PANEL =
  "min-h-0 flex-1 scrollbar-gutter-stable overflow-y-auto overscroll-contain py-4 outline-none";
// The difference between the tabs' full width and the scroller's inner width is the scrollbar gutter.
const PANEL_BODY =
  "ps-(--settings-inset) pe-[max(0px,calc(var(--settings-inset)_+_100%_-_100cqw))]";
const SORT_KEYS = new Set(["Space", "Enter", "Tab", "ArrowUp", "ArrowDown", "Escape"]);

export function SettingsSheet() {
  const open = useStore((s) => s.settingsOpen);
  const page = useStore((s) => s.settingsPage);
  const initialized = useStore((s) => s.initialized);
  const { guard, onCloseAutoFocus } = useTipGuard();

  return (
    <Sheet
      open={open}
      onOpenChange={(open) => (open ? actions.openSettings() : actions.closeSettings())}
    >
      <IconTip label="Settings" guard={guard}>
        <SheetTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Settings"
            disabled={!initialized}
            className="text-muted-foreground"
          >
            <SettingsIcon />
          </Button>
        </SheetTrigger>
      </IconTip>
      <SheetContent
        className="max-w-xl overflow-hidden"
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={(event) => {
          // The drag sensor handles keyboard movement and drops on the document.
          const fromHandle =
            event.target instanceof Element && event.target.closest("[data-agent-drag-handle]");
          if (
            !fromHandle ||
            !SORT_KEYS.has(event.code) ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey
          ) {
            event.stopPropagation();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('[data-agent-drag-handle][aria-pressed="true"]')
          ) {
            event.preventDefault();
          }
        }}
      >
        <SheetHeader className="shrink-0 pt-5 pr-14 sm:pl-5">
          <SheetTitle>Settings</SheetTitle>
          <SheetDescription>Manage your chat preferences, agents and MCP servers.</SheetDescription>
        </SheetHeader>
        <Tabs.Root
          value={page}
          onValueChange={(value) =>
            actions.openSettings(value === "agents" || value === "mcp" ? value : "chat")
          }
          className="@container flex min-h-0 flex-1 flex-col [--settings-inset:--spacing(4)] sm:[--settings-inset:--spacing(5)]"
        >
          <div className="shrink-0 border-b px-(--settings-inset) pb-3">
            <Tabs.List
              aria-label="Settings sections"
              className="relative isolate inline-grid grid-cols-3 rounded-lg bg-layer-2 p-1"
            >
              <span aria-hidden className="pointer-events-none absolute inset-1 -z-10">
                <span
                  className={cn(
                    "block h-full w-1/3 rounded-md bg-background shadow-raised transition-transform duration-200 ease-out motion-reduce:transition-none",
                    page === "agents" && "translate-x-full",
                    page === "mcp" && "translate-x-[200%]",
                  )}
                />
              </span>
              <Tabs.Trigger value="chat" className={TAB}>
                Chat
              </Tabs.Trigger>
              <Tabs.Trigger value="agents" className={TAB}>
                Agents
              </Tabs.Trigger>
              <Tabs.Trigger value="mcp" className={TAB}>
                MCP
              </Tabs.Trigger>
            </Tabs.List>
          </div>
          <Tabs.Content value="chat" className={PANEL}>
            <div className={PANEL_BODY}>
              <ChatSettings />
            </div>
          </Tabs.Content>
          <Tabs.Content
            value="agents"
            forceMount
            className={`${PANEL} data-[state=inactive]:hidden`}
          >
            <div className={PANEL_BODY}>
              <AgentSettingsPanel active={open && page === "agents"} />
            </div>
          </Tabs.Content>
          <Tabs.Content value="mcp" forceMount className={`${PANEL} data-[state=inactive]:hidden`}>
            <div className={PANEL_BODY}>
              <McpSettingsPanel active={open && page === "mcp"} />
            </div>
          </Tabs.Content>
        </Tabs.Root>
      </SheetContent>
    </Sheet>
  );
}

function ChatSettings() {
  const bionic = useStore((s) => s.bionic);
  const alerts = useStore((s) => s.alerts);
  const browserMcp = useStore((s) => s.browserMcp);
  const askAgents = useStore((s) => s.askAgents);

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Reading" className="rounded-lg border bg-layer-1">
        <h3 className="border-b px-3.5 py-2.5 text-sm font-semibold">Reading</h3>
        <div className="space-y-4 p-3.5">
          <VerbosityControl />
          <div className="space-y-3 border-t pt-3.5">
            <BionicControl />
            {bionic > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <BionicWeightControl kind="text" />
                <BionicWeightControl kind="bold" />
              </div>
            )}
          </div>
        </div>
      </section>
      <section aria-label="Alerts" className="divide-y rounded-lg border bg-layer-1">
        <h3 className="px-3.5 py-2.5 text-sm font-semibold">Alerts</h3>
        <SettingSwitch
          icon={Volume2Icon}
          name="Sound"
          checked={alerts.sound}
          onChange={(sound) => actions.setAlerts({ sound })}
        />
        <SettingSwitch
          icon={BellIcon}
          name="Desktop notifications"
          checked={alerts.notification}
          onChange={(notification) => actions.setAlerts({ notification })}
        />
      </section>
      <section aria-label="Tools" className="divide-y rounded-lg border bg-layer-1">
        <h3 className="px-3.5 py-2.5 text-sm font-semibold">Tools</h3>
        <SettingSwitch
          icon={GlobeIcon}
          name="Browser MCP"
          description="Let supported agents use VS Code’s browser in new chats. Requires PolycarbonChat Companion."
          checked={browserMcp}
          onChange={(enabled) => actions.setBrowserMcp(enabled)}
        />
        <SettingSwitch
          icon={MessagesSquareIcon}
          name="Ask other agents"
          description="Let an agent get another agent’s opinion in new chats, when you ask it to. The other one answers in read-only mode and uses its own quota."
          checked={askAgents}
          onChange={(enabled) => actions.setAskAgents(enabled)}
        />
      </section>
    </div>
  );
}

function SettingSwitch({
  icon: Icon,
  name,
  description,
  checked,
  onChange,
}: {
  icon: LucideIcon;
  name: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 hover:bg-accent">
      <Icon aria-hidden className="size-4 shrink-0 text-faint" />
      <span className="min-w-0 flex-1">
        <span className="block text-ui font-medium">{name}</span>
        {description && (
          <span id={id} className="mt-0.5 block text-xs text-muted-foreground">
            {description}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={name}
        aria-describedby={description ? id : undefined}
        className="peer sr-only"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden
        className="relative h-4.5 w-8 shrink-0 rounded-full border border-input bg-layer-3 transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-3 before:rounded-full before:bg-muted-foreground before:transition-transform peer-checked:border-primary peer-checked:bg-primary peer-checked:before:translate-x-3.5 peer-checked:before:bg-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring motion-reduce:transition-none motion-reduce:before:transition-none"
      />
    </label>
  );
}
