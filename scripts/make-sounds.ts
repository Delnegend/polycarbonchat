/**
 * Writes the three notification sounds in `media/sounds`. They are synthesised here, so there is nothing to
 * license and they can be changed by editing this file and running `bun scripts/make-sounds.ts`.
 *
 * - done:  two rising soft notes, "that finished"
 * - input: two quick high pings, "I need you"
 * - error: two low falling notes with a little buzz, "something went wrong"
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SAMPLE_RATE = 22_050;

type Note = {
  /** Pitch in Hz. */
  hz: number;
  /** When it starts and how long it rings, in seconds. */
  at: number;
  length: number;
  /** How much of each overtone is added: `[2nd, 3rd]`. More overtones sound brighter or buzzier. */
  overtones: [number, number];
};

/** Mixes notes into samples between -1 and 1. Each note fades in over 8 ms and dies away smoothly. */
export function synthesise(notes: Note[], seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (const note of notes) {
    const first = Math.round(note.at * SAMPLE_RATE);
    const count = Math.round(note.length * SAMPLE_RATE);
    for (let i = 0; i < count && first + i < out.length; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / 0.008);
      const decay =
        Math.exp((-5 * t) / note.length) * Math.min(1, (count - i) / (0.02 * SAMPLE_RATE));
      const phase = 2 * Math.PI * note.hz * t;
      const wave =
        Math.sin(phase) +
        note.overtones[0] * Math.sin(2 * phase) +
        note.overtones[1] * Math.sin(3 * phase);
      out[first + i]! += wave * attack * decay;
    }
  }
  return out;
}

/** 16-bit mono PCM in a WAV file, scaled so the loudest point is `peak` of the maximum. */
export function toWav(samples: Float32Array, peak = 0.45): Buffer {
  let loudest = 0;
  for (const s of samples) loudest = Math.max(loudest, Math.abs(s));
  const scale = loudest > 0 ? peak / loudest : 0;
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.round(s * scale * 32767), i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export const SOUNDS: Record<string, { notes: Note[]; seconds: number }> = {
  done: {
    seconds: 0.6,
    notes: [
      { hz: 523.25, at: 0, length: 0.28, overtones: [0.25, 0.08] },
      { hz: 783.99, at: 0.16, length: 0.44, overtones: [0.25, 0.08] },
    ],
  },
  input: {
    seconds: 0.5,
    notes: [
      { hz: 1318.5, at: 0, length: 0.2, overtones: [0.15, 0.35] },
      { hz: 1318.5, at: 0.19, length: 0.3, overtones: [0.15, 0.35] },
    ],
  },
  error: {
    seconds: 0.65,
    notes: [
      { hz: 196, at: 0, length: 0.3, overtones: [0.6, 0.45] },
      { hz: 130.81, at: 0.2, length: 0.45, overtones: [0.6, 0.45] },
    ],
  },
};

// Only when run directly, not when a test imports the functions above.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = join(fileURLToPath(new URL(".", import.meta.url)), "..", "media", "sounds");
  mkdirSync(dir, { recursive: true });
  for (const [name, { notes, seconds }] of Object.entries(SOUNDS)) {
    const wav = toWav(synthesise(notes, seconds));
    writeFileSync(join(dir, `${name}.wav`), wav);
    console.log(`${name}.wav  ${(wav.length / 1024).toFixed(0)} KB`);
  }
}
