// Dev probe: drive an ACP agent over ssh and dump every session update with timings.
// Usage: node scripts/acp-probe.mjs <ssh-target> <remote-cwd> "<prompt>" [agent command...]
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const [target, cwd, prompt, ...agentArgv] = process.argv.slice(2);
const agent = agentArgv.length ? agentArgv.join(" ") : "npx -y @zed-industries/claude-code-acp";
const t0 = Date.now();
const ms = () => `${String(Date.now() - t0).padStart(6)}ms`;

const remote = `PATH="$PATH:$HOME/.local/bin"; cd '${cwd}' && exec ${agent}`;
const child = spawn("ssh", ["-T", "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", target, `bash -lc '${remote.replaceAll("'", "'\\''")}'`], {
  stdio: ["pipe", "pipe", "pipe"],
});
child.stderr.on("data", (d) => process.stderr.write(`[stderr ${ms()}] ${d}`));

const stream = acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout));
const summarize = (u) => {
  const s = { kind: u.sessionUpdate };
  if (u.content?.text) s.text = u.content.text.slice(0, 160);
  if (u.toolCallId) s.toolCallId = u.toolCallId;
  if (u.title) s.title = u.title;
  if (u.status) s.status = u.status;
  if (u.kind && u.sessionUpdate !== "agent_message_chunk") s.toolKind = u.kind;
  if (Array.isArray(u.content)) s.contentItems = u.content.map((c) => c.type + ":" + (c.content?.text ?? "").slice(0, 60));
  if (u._meta) s.meta = JSON.stringify(u._meta).slice(0, 200);
  return s;
};

try {
  const result = await acp
    .client({ name: "terax-probe" })
    .onRequest(acp.methods.client.session.requestPermission, (ctx) => {
      console.log(ms(), "PERMISSION", ctx.params.toolCall?.title);
      const allow = ctx.params.options.find((o) => o.kind === "allow_once") ?? ctx.params.options[0];
      return { outcome: { outcome: "selected", optionId: allow.optionId } };
    })
    .connectWith(stream, async (ctx) => {
      const init = await ctx.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
      console.log(ms(), "INITIALIZED", JSON.stringify(init.agentCapabilities ?? {}).slice(0, 200));
      return ctx.buildSession(cwd).withSession(async (session) => {
        console.log(ms(), "SESSION", session.sessionId);
        if (process.env.ACP_PROBE_CONFIG) {
          const { writeFileSync } = await import("node:fs");
          writeFileSync(
            process.env.ACP_PROBE_CONFIG,
            JSON.stringify(session.newSessionResponse ?? {}, null, 2),
          );
        }
        session.prompt([{ type: "text", text: prompt }]);
        for (;;) {
          const m = await session.nextUpdate();
          if (m.kind === "stop") return m.stopReason;
          if (process.env.ACP_PROBE_DUMP) {
            const { appendFileSync } = await import("node:fs");
            appendFileSync(process.env.ACP_PROBE_DUMP, `${JSON.stringify(m.notification.update)}\n`);
          }
          console.log(ms(), JSON.stringify(summarize(m.notification.update)));
        }
      });
    });
  console.log(ms(), "STOP", result);
} catch (e) {
  console.error(ms(), "ERROR", e?.message ?? e);
} finally {
  child.kill();
  process.exit(0);
}
