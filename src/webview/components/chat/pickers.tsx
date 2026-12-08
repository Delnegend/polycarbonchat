import type * as acp from "@agentclientprotocol/sdk/unstable";
import { effortInfoOf } from "@shared/efforts";
import { prefKey } from "@shared/protocol";
import {
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  EllipsisIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  StarIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNarrow } from "@/hooks/use-narrow";
import {
  buildEntries,
  cycleValue,
  deriveGroups,
  flattenOptions,
  type PickerEntry,
  type PickerOption,
} from "@/lib/options";
import { actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

/** Zed's rule of thumb: a short list is a plain menu, five or more gets a search box. */
const SEARCH_THRESHOLD = 5;

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const ALT = MAC ? "⌥" : "Alt+";

/** A second list that opens beside a row, such as the reasoning levels of one model. */
export type Submenu = {
  title: string;
  current?: string;
  items: { value: string; name: string; description?: string | null }[];
  onPick: (value: string) => void;
};

type OptionEntry = Extract<PickerEntry, { type: "option" }>;

function PickerRow({
  entry,
  selected,
  query,
  showStar,
  onToggleFavorite,
  onSelect,
  sub,
  flyout,
  onFlyout,
  onPickSub,
}: {
  entry: OptionEntry;
  selected: boolean;
  query: string;
  showStar: boolean;
  onToggleFavorite?: (value: string, favorite: boolean) => void;
  onSelect: () => void;
  sub: Submenu | null;
  flyout: { key: string; keyboard: boolean } | null;
  onFlyout: (next: { key: string; keyboard: boolean } | null) => void;
  onPickSub: (value: string) => void;
}) {
  // Beside the list there is only room on a wide screen; in a narrow sidebar the menu opens below the row.
  const narrow = useNarrow(600);
  const row = (
    <CommandItem
      value={entry.key}
      onSelect={onSelect}
      className="group/row items-start gap-2 py-1.5"
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui">
          {entry.option.name}
          {query.trim() && entry.option.group && (
            <span className="ml-1.5 text-xs text-faint">{entry.option.group}</span>
          )}
        </div>
        {entry.option.description && (
          <div className="line-clamp-2 text-xs text-muted-foreground">
            {entry.option.description}
          </div>
        )}
      </div>
      {onToggleFavorite && showStar && (
        <button
          type="button"
          aria-label={entry.favorite ? "Remove from favorites" : "Add to favorites"}
          aria-pressed={entry.favorite}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(entry.option.value, !entry.favorite);
          }}
          className={cn(
            "mt-px flex size-4 shrink-0 items-center justify-center rounded text-faint hover:text-foreground",
            entry.favorite
              ? "text-warn hover:text-warn"
              : "opacity-0 group-hover/row:opacity-100 group-data-[selected=true]/row:opacity-100",
          )}
        >
          <StarIcon className={cn("size-3.5", entry.favorite && "fill-current")} />
        </button>
      )}
      {sub && selected && sub.current && (
        <span className="mt-px shrink-0 text-xs text-faint">
          {sub.items.find((i) => i.value === sub.current)?.name}
        </span>
      )}
      {sub && (
        <button
          type="button"
          data-flyout-toggle
          aria-label={`${sub.title} for ${entry.option.name}`}
          aria-haspopup="menu"
          aria-expanded={flyout?.key === entry.key}
          onClick={(e) => {
            // Opening the levels is its own action: it must not pick the model and close the list.
            e.stopPropagation();
            onFlyout(flyout?.key === entry.key ? null : { key: entry.key, keyboard: false });
          }}
          className={cn(
            "-my-0.5 flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground",
            flyout?.key === entry.key && "bg-accent text-foreground",
          )}
        >
          <ChevronRightIcon className="size-3.5" />
        </button>
      )}
      <CheckIcon
        className={cn("mt-0.5 size-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")}
      />
    </CommandItem>
  );
  if (!sub) return row;

  const focusables = (from: HTMLElement) => [...from.querySelectorAll<HTMLElement>("button")];

  return (
    <Popover
      modal={false}
      open={flyout?.key === entry.key}
      onOpenChange={(open) => {
        if (!open && flyout?.key === entry.key) onFlyout(null);
      }}
    >
      <PopoverAnchor asChild>{row}</PopoverAnchor>
      <PopoverContent
        side={narrow ? "bottom" : "right"}
        align={narrow ? "end" : "start"}
        sideOffset={narrow ? 2 : 6}
        collisionPadding={8}
        className="w-52 rounded-xl p-1 shadow-floating"
        role="menu"
        aria-label={sub.title}
        // Only the keyboard moves focus into the levels (the first one takes it); a click leaves it where it was.
        onOpenAutoFocus={(e) => !flyout?.keyboard && e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // The chevron toggles the levels itself, so pressing it must not also count as a click outside.
        onInteractOutside={(e) => {
          if ((e.target as HTMLElement).closest("[data-flyout-toggle]")) e.preventDefault();
        }}
        onKeyDown={(e) => {
          const buttons = focusables(e.currentTarget);
          const at = buttons.indexOf(document.activeElement as HTMLElement);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            buttons[(at + step + buttons.length) % buttons.length]?.focus();
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            onFlyout(null);
            document.querySelector<HTMLElement>("[cmdk-input]")?.focus();
          }
        }}
      >
        <div className="px-2 pt-1 pb-1 text-xs font-medium text-faint">{sub.title}</div>
        {sub.items.map((item, index) => (
          <button
            key={item.value}
            type="button"
            role="menuitemradio"
            aria-checked={selected && item.value === sub.current}
            autoFocus={flyout?.keyboard && index === 0}
            onClick={() => onPickSub(item.value)}
            className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-ui hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.name}</span>
              {item.description && (
                <span className="line-clamp-2 block text-xs text-muted-foreground">
                  {item.description}
                </span>
              )}
            </span>
            <CheckIcon
              className={cn(
                "mt-0.5 size-3.5 shrink-0",
                selected && item.value === sub.current ? "opacity-100" : "opacity-0",
              )}
            />
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/** An arrow that points the way the list opens, so it reads as "this unfolds up/left/...". */
function SideChevron({
  side,
  className,
}: {
  side: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  const Icon = {
    top: ChevronUpIcon,
    bottom: ChevronDownIcon,
    left: ChevronLeftIcon,
    right: ChevronRightIcon,
  }[side];
  return <Icon className={className} />;
}

export function OptionPicker({
  icon: Icon,
  leading,
  title,
  description,
  hint,
  label,
  value,
  options,
  favorites,
  onSelect,
  onToggleFavorite,
  open: controlledOpen,
  onOpenChange,
  side = "top",
  flexible = false,
  segment,
  submenu,
}: {
  icon?: LucideIcon;
  leading?: ReactNode;
  title: string;
  description?: string | null;
  hint?: string;
  label: string;
  value: string;
  options: PickerOption[];
  favorites?: ReadonlySet<string>;
  onSelect: (value: string) => void;
  onToggleFavorite?: (value: string, favorite: boolean) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: "top" | "bottom" | "left" | "right";
  /** May shrink (and truncate its label) when the toolbar is tight. Others keep their full size. */
  flexible?: boolean;
  /** Part of a joined control: the group supplies the background and the outer corners. */
  segment?: "first" | "last" | "only";
  /** Opened beside a row by its arrow button or the right arrow key. Return null for rows without one. */
  submenu?: (option: PickerOption) => Submenu | null;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState("");
  const [flyout, setFlyout] = useState<{ key: string; keyboard: boolean } | null>(null);
  // Closing the list hands focus back to the button, and focus alone would pop its tooltip open.
  const [tipOpen, setTipOpen] = useState(false);
  const ignoreFocusTip = useRef(false);

  const searchable = options.length >= SEARCH_THRESHOLD;
  const starred = favorites ?? new Set<string>();
  const entries = buildEntries(options, starred, query);

  const changeOpen = (next: boolean) => {
    if (next) {
      setQuery("");
      setActive(`all:${value}`);
    }
    setFlyout(null);
    setOwnOpen(next);
    onOpenChange?.(next);
  };

  const search = (next: string) => {
    setQuery(next);
    const first = buildEntries(options, starred, next).find((e) => e.type === "option");
    setActive(first?.type === "option" ? first.key : "");
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <Tooltip
        open={tipOpen && !open}
        onOpenChange={(next) => {
          if (next && ignoreFocusTip.current) return;
          setTipOpen(next);
        }}
      >
        <TooltipTrigger
          asChild
          // Focus opens a tooltip too, which is right when it comes from the Tab key. But a list that opens moves
          // focus onto its first picker by itself (the `...` menu does), and that is not the user asking: only
          // focus that the browser treats as the keyboard's (`:focus-visible`) may open it. Radix skips its own
          // handler when this one cancels the event.
          onFocus={(e) => {
            if (!e.currentTarget.matches(":focus-visible")) e.preventDefault();
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${title}: ${label}`}
              className={cn(
                "h-6 max-w-56 gap-1.5 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground",
                flexible ? "min-w-0 shrink" : "shrink-0",
                segment === "first" && "rounded-r-none",
                segment === "last" && "rounded-l-none",
              )}
            >
              {leading ?? (Icon && <Icon className="size-3.5 @max-[360px]:hidden" />)}
              <span className="truncate">{label}</span>
              <SideChevron side={side} className="size-3 opacity-60 @max-[360px]:hidden" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!open && (
          <TooltipContent side="top" className="max-w-64">
            <div className="font-medium">{title}</div>
            {description && <div className="mt-0.5 text-muted-foreground">{description}</div>}
            {hint && (
              <div className="mt-1.5 flex items-center justify-between gap-4 border-t pt-1.5">
                <span>Change</span>
                <Kbd>{hint}</Kbd>
              </div>
            )}
          </TooltipContent>
        )}
      </Tooltip>
      <PopoverContent
        side={side}
        align="start"
        className="w-80 rounded-xl p-0 shadow-floating"
        onCloseAutoFocus={() => {
          setTipOpen(false);
          ignoreFocusTip.current = true;
          setTimeout(() => (ignoreFocusTip.current = false), 600);
        }}
      >
        <Command
          shouldFilter={false}
          value={active}
          onValueChange={setActive}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" || !submenu) return;
            const entry = entries.find((x) => x.type === "option" && x.key === active);
            if (entry?.type === "option" && submenu(entry.option)) {
              e.preventDefault();
              setFlyout({ key: entry.key, keyboard: true });
            }
          }}
        >
          {searchable && (
            <CommandInput
              value={query}
              onValueChange={search}
              placeholder={`Search ${title.toLowerCase()}…`}
            />
          )}
          <CommandList className="max-h-80">
            {entries.length === 0 && (
              <div className="py-6 text-center text-ui text-muted-foreground">No matches</div>
            )}
            {entries.map((entry, index) =>
              entry.type === "heading" ? (
                <div
                  key={`h:${entry.label}:${index}`}
                  className="px-2 pt-2 pb-1 text-xs font-medium text-faint first:pt-1"
                >
                  {entry.label}
                </div>
              ) : (
                <PickerRow
                  key={entry.key}
                  entry={entry}
                  selected={entry.option.value === value}
                  query={query}
                  showStar={searchable}
                  onToggleFavorite={onToggleFavorite}
                  onSelect={() => {
                    onSelect(entry.option.value);
                    changeOpen(false);
                  }}
                  sub={submenu?.(entry.option) ?? null}
                  flyout={flyout}
                  onFlyout={setFlyout}
                  onPickSub={(subValue) => {
                    submenu?.(entry.option)?.onPick(subValue);
                    changeOpen(false);
                  }}
                />
              ),
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A short list without favourites, such as the agent list on the start page. */
export function PickerPill(props: {
  icon?: LucideIcon;
  leading?: ReactNode;
  title: string;
  label: string;
  value: string;
  options: PickerOption[];
  onSelect: (value: string) => void;
}) {
  return <OptionPicker {...props} />;
}

const CATEGORY_ICON: Record<string, LucideIcon> = {
  model: SparklesIcon,
  thought_level: BrainIcon,
  speed: ZapIcon,
};

/** Same order as Zed's toolbar; anything else lives in the overflow menu. */
const TOOLBAR_ORDER = ["speed", "thought_level", "mode", "model"];

type SelectOption = Extract<acp.SessionConfigOption, { type: "select" }>;

function selectChoices(option: SelectOption): PickerOption[] {
  const flat = flattenOptions(option.options);
  return option.category === "model" ? deriveGroups(flat) : flat;
}

function inToolbar(option: acp.SessionConfigOption): boolean {
  const category = option.category ?? "";
  if (option.type === "boolean") return category === "speed";
  return ["model", "thought_level", "mode"].includes(category) && selectChoices(option).length > 0;
}

function BooleanPill({
  option,
  sessionId,
}: {
  option: Extract<acp.SessionConfigOption, { type: "boolean" }>;
  sessionId: string;
}) {
  const Icon = CATEGORY_ICON[option.category ?? ""] ?? SlidersHorizontalIcon;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={option.currentValue}
      title={option.description ?? option.name}
      className={cn(
        "h-7 shrink-0 gap-1.5 px-2 text-ui font-normal",
        option.currentValue ? "text-foreground" : "text-muted-foreground",
      )}
      onClick={() => actions.setConfig(sessionId, option.id, !option.currentValue)}
    >
      <Icon className="size-3.5" />
      {option.name}
      {option.currentValue && <CheckIcon className="size-3" />}
    </Button>
  );
}

/** The model, mode and reasoning pickers an agent exposes, plus an overflow menu for the rest. */
export function ConfigPills({
  sessionId,
  agentId,
  modes,
  configOptions,
}: {
  sessionId: string;
  agentId: string;
  modes: acp.SessionModeState | null;
  configOptions: acp.SessionConfigOption[];
}) {
  const prefs = useStore((s) => s.prefs);
  const efforts = useStore((s) => s.efforts[agentId]);
  const [modelOpen, setModelOpen] = useState(false);

  const favoritesFor = (configId: string) =>
    new Set(prefs.favorites[prefKey(agentId, configId)] ?? []);

  const toolbar = TOOLBAR_ORDER.flatMap((category) => {
    const found = configOptions.find((o) => o.category === category && inToolbar(o));
    return found ? [found] : [];
  });
  const overflow = configOptions.filter((o) => !toolbar.includes(o));
  const hasModeOption = configOptions.some((o) => o.category === "mode");
  const model = toolbar.find(
    (o): o is SelectOption => o.category === "model" && o.type === "select",
  );
  const effort = toolbar.find(
    (o): o is SelectOption => o.category === "thought_level" && o.type === "select",
  );
  const mode = toolbar.find((o): o is SelectOption => o.category === "mode" && o.type === "select");
  const speed = toolbar.find(
    (o): o is Extract<acp.SessionConfigOption, { type: "boolean" }> => o.type === "boolean",
  );

  // Alt+M opens the model list, Alt+Shift+M steps through favourites, Alt+T steps through reasoning levels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      const step = (
        option: SelectOption | undefined,
        favorites: Set<string>,
        direction: 1 | -1,
      ) => {
        if (!option) return;
        const next = cycleValue(selectChoices(option), favorites, option.currentValue, direction);
        if (next) actions.setConfig(sessionId, option.id, next);
      };
      if (e.code === "KeyM" && !e.shiftKey && model) {
        e.preventDefault();
        setModelOpen((open) => !open);
      } else if (e.code === "KeyM" && e.shiftKey && model) {
        e.preventDefault();
        step(model, favoritesFor(model.id), 1);
      } else if (e.code === "KeyT" && effort) {
        e.preventDefault();
        step(effort, new Set(), e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads current options on each key press
  }, [sessionId, model, effort, prefs]);

  // What each model offers for reasoning. The current model's answer is live; the others come from what
  // the host learned by trying them (see discoverEfforts), and have no menu until that is known.
  const modelSubmenu = (choice: PickerOption): Submenu | null => {
    if (!model) return null;
    const isCurrent = choice.value === model.currentValue;
    const info = isCurrent ? effortInfoOf(configOptions) : efforts?.[choice.value];
    if (!info) return null;
    const currentEffort = configOptions.find((o) => o.id === info.configId)?.currentValue;
    return {
      title: info.name,
      current: isCurrent && typeof currentEffort === "string" ? currentEffort : undefined,
      items: info.options,
      onPick: (value) =>
        isCurrent
          ? actions.setConfig(sessionId, info.configId, value)
          : actions.setModel(sessionId, model.id, choice.value, { configId: info.configId, value }),
    };
  };

  const renderSelect = (
    option: SelectOption,
    side: "top" | "left" = "top",
    segment?: "first" | "last" | "only",
  ) => {
    const choices = selectChoices(option);
    const current = choices.find((o) => o.value === option.currentValue);
    const isModel = option.category === "model";
    return (
      <OptionPicker
        key={option.id}
        icon={CATEGORY_ICON[option.category ?? ""] ?? SlidersHorizontalIcon}
        title={option.name}
        description={current?.description ?? option.description}
        hint={isModel ? `${ALT}M` : option.category === "thought_level" ? `${ALT}T` : undefined}
        label={current?.name ?? option.currentValue}
        value={option.currentValue}
        options={choices}
        favorites={favoritesFor(option.id)}
        onSelect={(value) => actions.setConfig(sessionId, option.id, value)}
        onToggleFavorite={(value, favorite) =>
          actions.toggleFavorite(agentId, option.id, value, favorite)
        }
        flexible={isModel}
        segment={segment}
        submenu={isModel ? modelSubmenu : undefined}
        open={isModel ? modelOpen : undefined}
        onOpenChange={
          isModel
            ? (open) => {
                setModelOpen(open);
                if (open) actions.discoverEfforts(agentId);
              }
            : undefined
        }
        side={side}
      />
    );
  };

  return (
    <>
      {modes && !hasModeOption && modes.availableModes.length > 0 && (
        <OptionPicker
          icon={SlidersHorizontalIcon}
          title="Mode"
          label={modes.availableModes.find((m) => m.id === modes.currentModeId)?.name ?? "Mode"}
          value={modes.currentModeId}
          options={modes.availableModes.map((m) => ({
            value: m.id,
            name: m.name,
            description: m.description,
          }))}
          onSelect={(modeId) => actions.setMode(sessionId, modeId)}
        />
      )}
      {speed && <BooleanPill option={speed} sessionId={sessionId} />}
      {mode && renderSelect(mode)}
      {/* The reasoning level belongs to the model, so the two read as one joined control. */}
      {(model || effort) && (
        <div
          role="group"
          aria-label="Model and reasoning"
          className="flex min-w-0 shrink items-center rounded-md"
        >
          {model && renderSelect(model, "top", effort ? "first" : "only")}
          {model && effort && <span aria-hidden className="h-4 w-px shrink-0 bg-border" />}
          {effort && renderSelect(effort, "top", model ? "last" : "only")}
        </div>
      )}
      {overflow.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="More options"
              className="size-7 shrink-0 text-muted-foreground"
            >
              <EllipsisIcon />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            className="w-72 rounded-xl p-1.5 shadow-floating"
          >
            {overflow.map((option) =>
              option.type === "boolean" ? (
                <div
                  key={option.id}
                  className="flex items-center justify-between gap-3 px-2 py-1 text-ui"
                >
                  <span>{option.name}</span>
                  <BooleanPill option={option} sessionId={sessionId} />
                </div>
              ) : (
                <div
                  key={option.id}
                  className="flex items-center justify-between gap-3 px-2 py-0.5 text-ui"
                >
                  <span className="shrink-0">{option.name}</span>
                  {renderSelect(option, "left")}
                </div>
              ),
            )}
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}
