import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join, win32 } from "node:path";

/** Where a program was found. `onPath` programs can be started by their bare name; the others need their full path. */
export type Found = { path: string; onPath: boolean };

/**
 * The folders programs are usually installed in by their own installers, which are often not on the PATH VS Code was
 * started with (a launcher does not read the shell's start-up files). Only folders a user puts programs in on
 * purpose: nothing that holds the system's own programs.
 */
export function installFolders(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? win32.join(home, "AppData", "Local");
    const roaming = env.APPDATA ?? win32.join(home, "AppData", "Roaming");
    return [
      win32.join(roaming, "npm"),
      win32.join(home, ".local", "bin"),
      win32.join(home, ".bun", "bin"),
      win32.join(home, ".cargo", "bin"),
      win32.join(home, "go", "bin"),
      win32.join(local, "Programs"),
    ];
  }
  return [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".cargo", "bin"),
    join(home, "go", "bin"),
    join(home, ".npm-global", "bin"),
    join(home, ".volta", "bin"),
    join(home, ".deno", "bin"),
    join(home, ".opencode", "bin"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
    "/home/linuxbrew/.linuxbrew/bin",
    "/snap/bin",
  ];
}

/** Whether `file` is a program that can be run. */
async function runnable(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    // Windows has no execute permission: what makes a file a program is its ending (see `PATHEXT`).
    if (platform !== "win32") await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Which of these programs are installed, found the way a terminal would: in each folder of the PATH, as the name
 * itself, and on Windows with each of its program endings (`.exe`, `.cmd`) added. After the PATH the usual install
 * folders are looked in (see `installFolders`), for programs the PATH does not reach. It starts nothing.
 *
 * The PATH is that of the program asking, which is the one the agents are started with.
 */
export async function findPrograms(
  names: readonly string[],
  options: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    /** Folders to look in after the PATH. */
    extra?: readonly string[];
  } = {},
): Promise<Map<string, Found>> {
  const { env = process.env, platform = process.platform } = options;
  const extra = options.extra ?? installFolders(platform, env);
  // Windows spells it "Path", and any capitals do.
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  const onPath = [...new Set((pathKey ? (env[pathKey] ?? "") : "").split(delimiter))].filter(
    (folder) => folder.length > 0,
  );
  const elsewhere = [...new Set(extra)].filter((folder) => !onPath.includes(folder));
  const endings =
    platform === "win32"
      ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)]
      : [""];

  const look = async (name: string): Promise<[string, Found] | null> => {
    for (const [folders, isOnPath] of [
      [onPath, true],
      [elsewhere, false],
    ] as const) {
      for (const folder of folders) {
        for (const ending of endings) {
          const path = join(folder, name + ending);
          if (await runnable(path, platform)) return [name, { path, onPath: isOnPath }];
        }
      }
    }
    return null;
  };
  const found = await Promise.all(names.map(look));
  return new Map(found.filter((entry): entry is [string, Found] => entry !== null));
}
