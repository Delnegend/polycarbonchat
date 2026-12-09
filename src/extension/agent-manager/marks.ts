import { markKey, readMarks, withName, withPinned, type Marks } from "../../shared/marks";
import type { Hub } from "./hub";

/** The names and pins the user gives chats. They outlive the window, and every chat view shows the same ones. */
export class ChatMarks {
  constructor(private readonly hub: Hub) {}

  get(): Marks {
    return readMarks(this.hub.context.globalState.get("chatMarks"));
  }

  private save(marks: Marks): void {
    void this.hub.context.globalState.update("chatMarks", marks);
    this.hub.fire({ type: "marks", marks });
  }

  setPinned(agentId: string, sessionId: string, pinned: boolean): void {
    this.save(withPinned(this.get(), markKey(agentId, sessionId), pinned));
  }

  /** An empty or missing name takes the user's name away, and the chat goes back to the agent's own title. */
  rename(agentId: string, sessionId: string, name: string | null): void {
    this.save(withName(this.get(), markKey(agentId, sessionId), name));
  }

  /** A chat that is gone for good has no use for its name or pin. */
  forget(agentId: string, sessionId: string): void {
    const key = markKey(agentId, sessionId);
    const marks = this.get();
    if (!marks.pinned.includes(key) && !(key in marks.names)) return;
    this.save(withName(withPinned(marks, key, false), key, null));
  }
}
