import type { GitStatusCode } from "./gitStatusUtils";

export function explorerGitTextClass(code: GitStatusCode): string {
  switch (code) {
    case "M":
      return "text-amber-600 dark:text-amber-400";
    case "A":
    case "U":
      return "text-emerald-600 dark:text-emerald-400";
    case "R":
      return "text-sky-600 dark:text-sky-400";
    case "D":
      return "text-rose-600 dark:text-rose-400";
  }
}
