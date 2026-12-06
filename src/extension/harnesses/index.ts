import { omp } from "./omp";
import type { AgentIdentity, Harness } from "./types";

export type { AgentIdentity, Harness } from "./types";

/** Agents that get special treatment. Add one here and give it the hooks it needs. */
const harnesses: Harness[] = [omp];

export function harnessFor(agent: AgentIdentity): Harness | undefined {
  return harnesses.find((h) => h.matches(agent));
}
