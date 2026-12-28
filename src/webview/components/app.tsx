import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBionicWeights } from "@/hooks/use-bionic-weights";
import { useTheme } from "@/hooks/use-theme";
import { actions, useStore } from "@/lib/store";
import { hiddenActivity } from "@/lib/tools";
import { detailOf } from "@shared/detail";
import { DropOverlay } from "./chat/drop-overlay";

import { Composer } from "./chat/composer";
import { PermissionDock, PlanDock, TaskDock } from "./chat/docks";
import { ElicitationDock } from "./chat/elicitation-dock";
import { Header } from "./chat/header";
import { Home } from "./chat/home";
import { Timeline } from "./chat/timeline";
import { WorkingIndicator } from "./chat/working-indicator";

function SessionView({ sessionId }: { sessionId: string }) {
  const session = useStore((s) => s.states[sessionId]);
  const cwd = useStore((s) => s.context?.cwd);
  const detail = useStore((s) => s.detail);
  const agentId = useStore((s) => s.metas[sessionId]?.agentId);
  const opening = useStore((s) => s.opening === sessionId);
  const agentStatus = useStore((s) => s.agents.find((a) => a.id === agentId)?.status);
  const creating = useStore((s) => s.creating !== null && s.creating === s.navigationId);
  // Agent readiness only means it can open a chat. Wait for the current navigation to finish too.
  const showComposer = agentStatus === "ready" && !opening && !creating;

  if (!session) {
    return (
      <div className="flex flex-1 items-center justify-center text-ui text-muted-foreground">
        <Spinner className="mr-2 size-3.5" /> Opening chat…
      </div>
    );
  }

  const showingChat = !(session.items.length === 0 && !session.running && !opening);
  // The status line names what the agent is doing only when the chat itself does not (the step is hidden).
  const activity = hiddenActivity(
    session.items,
    detailOf(detail),
    session.running,
    cwd,
    session.subagents,
  );

  return (
    <>
      {session.items.length === 0 && !session.running && !opening ? (
        <Home draft />
      ) : (
        <div className="relative min-h-0 flex-1">
          <Timeline
            session={session}
            cwd={cwd}
            detail={detail}
            onRestartAgent={
              agentStatus === "error" && agentId ? () => actions.restartAgent(agentId) : undefined
            }
          />
          {opening && session.items.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-ui text-muted-foreground">
              <Spinner className="mr-2 size-3.5" /> Loading history…
            </div>
          )}
        </div>
      )}
      <Dock>
        {/* Fixed above the chat box, not part of the scrolling chat, so it stays put while the chat glides. It is
            always there (invisible when idle), so it never moves anything either. */}
        {showingChat && (
          <WorkingIndicator
            active={session.running}
            since={session.turnStartedAt}
            label={activity ?? undefined}
          />
        )}
        <PermissionDock session={session} cwd={cwd} />
        <ElicitationDock session={session} />
        {/* "Messages only" means just the prompt, the answer and one status line. */}
        <PlanDock plan={detail === "messages" ? null : session.plan} />
        <TaskDock session={session} />
        {creating && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 text-ui text-muted-foreground"
          >
            <Spinner className="size-3.5" /> Opening chat…
          </div>
        )}
        {showComposer && <Composer sessionId={sessionId} />}
      </Dock>
    </>
  );
}

function Dock({ children }: { children: React.ReactNode }) {
  return (
    <div className="shrink-0 pb-3">
      {/* No gap: each card brings its own spacing inside its slide-open area, so a shut one leaves none behind. */}
      <div className="chat-column flex flex-col">{children}</div>
    </div>
  );
}

export function App() {
  useTheme();
  useBionicWeights();
  const initialized = useStore((s) => s.initialized);
  const sessionId = useStore((s) => s.active?.sessionId ?? null);

  return (
    <TooltipProvider delayDuration={400}>
      <div className="@container flex h-full flex-col">
        <DropOverlay />
        <Header />
        {!initialized ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Spinner />
          </div>
        ) : sessionId ? (
          <SessionView sessionId={sessionId} />
        ) : (
          <Home />
        )}
        <Toaster />
      </div>
    </TooltipProvider>
  );
}
