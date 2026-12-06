type SessionKiller = (chatSessionId: string) => void;

let killer: SessionKiller | null = null;

export function registerAcpSessionKiller(fn: SessionKiller): void {
  killer = fn;
}

export function killAcpSession(chatSessionId: string): void {
  killer?.(chatSessionId);
}
