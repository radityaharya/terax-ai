/** Splits one line into arguments. Single and double quotes group words; inside
 *  double quotes `\"` is a literal quote. Backslashes elsewhere are literal so
 *  Windows paths survive. */
export function splitArgs(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let started = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (quote === '"' && ch === "\\" && input[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) {
        out.push(cur);
        cur = "";
        started = false;
      }
    } else {
      cur += ch;
      started = true;
    }
  }
  if (started) out.push(cur);
  return out;
}

/** Inverse of {@link splitArgs}: quotes only the arguments that need it. */
export function joinArgs(args: readonly string[]): string {
  return args
    .map((a) =>
      a === "" || /[\s"']/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a,
    )
    .join(" ");
}
