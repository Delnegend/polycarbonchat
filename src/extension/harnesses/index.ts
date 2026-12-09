import { claude } from "./claude";
import { omp } from "./omp";
import { opencode } from "./opencode";
import type { AgentIdentity, Harness } from "./types";

export type { AgentIdentity, Harness } from "./types";

/** Agents that get special treatment. Add one here and give it the hooks it needs. */
const harnesses: Harness[] = [omp, claude, opencode];

export function harnessFor(agent: AgentIdentity): Harness | undefined {
  return harnesses.find((h) => h.matches(agent));
}
