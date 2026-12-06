/**
 * Plays a sound from the address the extension gave, on the machine the chat is shown on. That is the user's own
 * machine even over Remote SSH or in a dev container, which is the point. Never throws: a sound is a nicety.
 */
export function playSound(url: string): void {
  try {
    void new Audio(url).play().catch(() => undefined);
  } catch {
    // No audio on this system.
  }
}
