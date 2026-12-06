import { Channel, invoke } from "@tauri-apps/api/core";
import type { WorkspaceEnv } from "@/modules/workspace";

export type AcpExit = {
  code: number | null;
  stderrTail: string;
  reason: string | null;
};

export type AcpSpawnOptions = {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string | null;
  workspace?: WorkspaceEnv | null;
};

export type AcpProcessTransport = {
  readonly id: number;
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;
  readonly exited: Promise<AcpExit>;
  readonly exitInfo: AcpExit | null;
  kill: () => Promise<void>;
};

function toBytes(
  data: ArrayBuffer | Uint8Array | ArrayBufferView | number[],
): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

function ownedSlice(chunk: Uint8Array): Uint8Array {
  if (chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength) {
    return chunk;
  }
  return chunk.slice();
}

export async function spawnAcpProcess(
  opts: AcpSpawnOptions,
): Promise<AcpProcessTransport> {
  let sessionId: number | null = null;
  let closed = false;
  let exitInfo: AcpExit | null = null;
  let readableController: ReadableStreamDefaultController<Uint8Array> | null =
    null;

  let resolveExit!: (exit: AcpExit) => void;
  const exited = new Promise<AcpExit>((resolve) => {
    resolveExit = resolve;
  });

  const closeReadable = () => {
    if (closed) return;
    closed = true;
    try {
      readableController?.close();
    } catch {}
  };

  const kill = async (): Promise<void> => {
    const id = sessionId;
    sessionId = null;
    closeReadable();
    if (id == null) return;
    try {
      await invoke("acp_kill", { id });
    } catch {}
  };

  const onData = new Channel<ArrayBuffer>();
  const onExit = new Channel<AcpExit>();

  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      readableController = controller;
    },
    cancel() {
      return kill();
    },
  });

  onData.onmessage = (buf) => {
    if (closed) return;
    const bytes = toBytes(buf);
    if (bytes.byteLength === 0) return;
    try {
      readableController?.enqueue(bytes);
    } catch {
      closed = true;
    }
  };

  onExit.onmessage = (info) => {
    exitInfo = info;
    sessionId = null;
    closeReadable();
    resolveExit(info);
  };

  const envPayload =
    opts.env && Object.keys(opts.env).length > 0 ? opts.env : null;

  try {
    sessionId = await invoke<number>("acp_spawn", {
      command: opts.command,
      args: opts.args,
      env: envPayload,
      cwd: opts.cwd ?? null,
      workspace: opts.workspace ?? null,
      onData,
      onExit,
    });
  } catch (err) {
    closeReadable();
    throw err;
  }

  // Handle the race where onExit arrived before acp_spawn resolved.
  if (exitInfo !== null) {
    sessionId = null;
  }

  const writable = new WritableStream<Uint8Array>({
    async write(chunk) {
      const id = sessionId;
      if (id == null || closed) {
        throw new Error("acp: agent stdin is closed");
      }
      await invoke("acp_write", ownedSlice(chunk), {
        headers: { "x-terax-acp-id": String(id) },
      });
    },
    async close() {
      await kill();
    },
    async abort() {
      await kill();
    },
  });

  const spawnedId = sessionId ?? -1;

  return {
    get id() {
      return spawnedId;
    },
    readable,
    writable,
    exited,
    get exitInfo() {
      return exitInfo;
    },
    kill,
  };
}
