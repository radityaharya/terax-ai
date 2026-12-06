// SDK-free so the control bridge can register it at startup without pulling ACP into the boot bundle.
import { focusLeafInput } from "@/modules/terminal/lib/terminalSessionApi";

export type ControlTerminalOpenParams = {
  host?: string;
  cwd?: string;
  title?: string;
};

export type ControlTerminalOpenResult = {
  terminal_id: number;
};

export type ControlTerminalReadParams = {
  terminal_id: number;
  mode?: "screen" | "scrollback";
  lines?: number;
  since_offset?: number;
};

export type ControlTerminalReadResult = {
  text: string;
  offset: number;
  cursor?: { row: number; col: number };
  running: boolean;
  exit_code: number | null;
};

export type ControlTerminalWriteParams = {
  terminal_id: number;
  text: string;
  submit?: boolean;
};

export type ControlTerminalWriteResult = {
  written: number;
};

export type ControlTerminalKeyParams = {
  terminal_id: number;
  keys: string[];
};

export type ControlTerminalRunParams = {
  terminal_id?: number;
  command: string;
  timeout_ms?: number;
  new?: boolean;
  cwd?: string;
};

export type ControlTerminalRunResult = {
  terminal_id: number;
  output: string;
  exit_code: number | null;
  timed_out: boolean;
};

export type AcpTerminalControlBridge = {
  terminalOpen: (
    params: ControlTerminalOpenParams,
  ) => Promise<ControlTerminalOpenResult>;
  terminalRead: (
    params: ControlTerminalReadParams,
  ) => Promise<ControlTerminalReadResult>;
  terminalWrite: (
    params: ControlTerminalWriteParams,
  ) => Promise<ControlTerminalWriteResult>;
  terminalKey: (
    params: ControlTerminalKeyParams,
  ) => Promise<Record<string, never>>;
  terminalRun?: (
    params: ControlTerminalRunParams,
  ) => Promise<ControlTerminalRunResult>;
  focusTerminal?: (terminalId: number) => void;
};

let activeBridge: AcpTerminalControlBridge | null = null;

export function registerAcpTerminalBridge(
  bridge: AcpTerminalControlBridge | null,
): void {
  activeBridge = bridge;
}

export function getAcpTerminalBridge(): AcpTerminalControlBridge | null {
  return activeBridge;
}

export function focusAcpTerminal(leafId: number): boolean {
  if (!Number.isFinite(leafId)) return false;
  if (activeBridge?.focusTerminal) {
    activeBridge.focusTerminal(leafId);
    return true;
  }
  focusLeafInput(leafId);
  return true;
}
