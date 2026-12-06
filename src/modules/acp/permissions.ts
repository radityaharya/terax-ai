import { create } from "zustand";

export type AcpPermissionOptionKind =
  | "allow_once"
  | "allow_always"
  | "reject_once"
  | "reject_always";

export type AcpPermissionOption = {
  optionId: string;
  name: string;
  kind: AcpPermissionOptionKind;
};

export type AcpLocation = {
  path: string;
  line?: number | null;
};

export type PendingAcpPermission = {
  approvalId: string;
  chatSessionId: string;
  toolCallId: string;
  title: string;
  kind?: string;
  locations?: AcpLocation[];
  rawInput?: unknown;
  options: AcpPermissionOption[];
  resolve: (optionId: string) => void;
  cancel: () => void;
};

type State = {
  pending: Record<string, PendingAcpPermission>;
  register: (entry: PendingAcpPermission) => void;
  remove: (approvalId: string) => PendingAcpPermission | null;
};

export const useAcpPermissionsStore = create<State>((set, get) => ({
  pending: {},
  register: (entry) =>
    set((s) => ({
      pending: { ...s.pending, [entry.approvalId]: entry },
    })),
  remove: (approvalId) => {
    const existing = get().pending[approvalId] ?? null;
    if (!existing) return null;
    set((s) => {
      const next = { ...s.pending };
      delete next[approvalId];
      return { pending: next };
    });
    return existing;
  },
}));

export function registerAcpPermission(entry: PendingAcpPermission): void {
  useAcpPermissionsStore.getState().register(entry);
}

export function selectAcpPermission(
  approvalId: string,
  optionId: string,
): boolean {
  const entry = useAcpPermissionsStore.getState().remove(approvalId);
  if (!entry) return false;
  entry.resolve(optionId);
  return true;
}

export function respondAcpPermissionBoolean(
  approvalId: string,
  approved: boolean,
): boolean {
  const entry = useAcpPermissionsStore.getState().remove(approvalId);
  if (!entry) return false;
  const preferred: AcpPermissionOptionKind[] = approved
    ? ["allow_once", "allow_always"]
    : ["reject_once", "reject_always"];
  for (const kind of preferred) {
    const match = entry.options.find((o) => o.kind === kind);
    if (match) {
      entry.resolve(match.optionId);
      return true;
    }
  }
  entry.cancel();
  return true;
}

export function cancelAcpPermission(approvalId: string): boolean {
  const entry = useAcpPermissionsStore.getState().remove(approvalId);
  if (!entry) return false;
  entry.cancel();
  return true;
}

export function cancelAcpPermissionsForSession(chatSessionId: string): void {
  const pending = useAcpPermissionsStore.getState().pending;
  for (const entry of Object.values(pending)) {
    if (entry.chatSessionId === chatSessionId) {
      cancelAcpPermission(entry.approvalId);
    }
  }
}
