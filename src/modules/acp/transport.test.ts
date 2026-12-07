import { beforeEach, describe, expect, it, vi } from "vitest";
import { type AcpExit, spawnAcpProcess } from "./transport";

const bridge = vi.hoisted(() => ({
  channels: [] as Array<{ onmessage: (value: unknown) => void }>,
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: bridge.invoke,
  Channel: class {
    onmessage = (_value: unknown) => {};
    constructor() {
      bridge.channels.push(this);
    }
    toJSON() {
      return "__CHANNEL__";
    }
  },
}));

beforeEach(() => {
  bridge.channels.length = 0;
  bridge.invoke.mockReset();
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

describe("spawnAcpProcess transport adapter", () => {
  it("spawns via acp_spawn, streams onData chunks, and writes raw bytes with session header", async () => {
    bridge.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "acp_spawn") return 42;
      return undefined;
    });

    const proc = await spawnAcpProcess({
      command: "npx",
      args: ["-y", "@agentclientprotocol/claude-agent-acp"],
      env: { FOO: "bar" },
      cwd: "/repo",
      workspace: { kind: "ssh", hostId: "h1" },
    });

    expect(proc.id).toBe(42);
    expect(bridge.invoke).toHaveBeenCalledWith(
      "acp_spawn",
      expect.objectContaining({
        command: "npx",
        args: ["-y", "@agentclientprotocol/claude-agent-acp"],
        env: { FOO: "bar" },
        cwd: "/repo",
        workspace: { kind: "ssh", hostId: "h1" },
      }),
    );

    // Channel 0 = onData, Channel 1 = onExit.
    const onData = bridge.channels[0];
    const onExit = bridge.channels[1];

    // Write a sub-slice of a larger buffer to verify byteOffset slicing.
    const padded = encoder.encode('XX{"jsonrpc":"2.0"}\nYY');
    const slice = padded.subarray(2, padded.length - 2);
    const writer = proc.writable.getWriter();
    await writer.write(slice);
    writer.releaseLock();

    const writeCall = bridge.invoke.mock.calls.find(
      ([cmd]) => cmd === "acp_write",
    );
    expect(writeCall).toBeDefined();
    expect(writeCall?.[2]).toEqual({ headers: { "x-terax-acp-id": "42" } });
    expect(decoder.decode(writeCall?.[1] as Uint8Array)).toBe(
      '{"jsonrpc":"2.0"}\n',
    );

    // Deliver stdout bytes via onData and then close via onExit.
    const payload = encoder.encode('{"result":"ok"}\n');
    onData.onmessage(payload.buffer);
    const exitPayload: AcpExit = {
      code: 0,
      stderrTail: "",
      reason: null,
    };
    onExit.onmessage(exitPayload);

    const reader = proc.readable.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toBe('{"result":"ok"}\n');
    const second = await reader.read();
    expect(second.done).toBe(true);
    expect(await proc.exited).toEqual(exitPayload);
    expect(proc.exitInfo).toEqual(exitPayload);

    // Writing after exit rejects cleanly.
    const postWriter = proc.writable.getWriter();
    await expect(postWriter.write(encoder.encode("hi"))).rejects.toThrow(
      /stdin is closed/,
    );
  });

  it("buffers onData chunks emitted before acp_spawn resolves", async () => {
    bridge.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "acp_spawn") {
        // Emit data synchronously before resolving the spawn promise.
        bridge.channels[0].onmessage(encoder.encode("early\n").buffer);
        return 7;
      }
      return undefined;
    });

    const proc = await spawnAcpProcess({ command: "agent", args: [] });
    const reader = proc.readable.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toBe("early\n");

    await proc.kill();
    expect(bridge.invoke).toHaveBeenCalledWith("acp_kill", { id: 7 });
    // Second kill is idempotent.
    await proc.kill();
    const kills = bridge.invoke.mock.calls.filter(
      ([cmd]) => cmd === "acp_kill",
    );
    expect(kills).toHaveLength(1);
  });

  it("rethrows when acp_spawn fails", async () => {
    bridge.invoke.mockRejectedValueOnce(new Error("acp: command not found"));
    await expect(
      spawnAcpProcess({ command: "missing", args: [] }),
    ).rejects.toThrow(/command not found/);
  });
});
