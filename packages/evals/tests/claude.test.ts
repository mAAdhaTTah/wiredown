import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ClaudeError, parseEvents, readTranscript, runClaude } from "../src/claude";

// A stand-in `claude` on a temp PATH. It logs what it was given and prints
// the events STUB_MODE names, one JSON object per line.
const bin = mkdtempSync(join(tmpdir(), "wiredown-stub-"));
const cwd = mkdtempSync(join(tmpdir(), "wiredown-stub-cwd-"));
const log = join(bin, "log.json");
writeFileSync(
  join(bin, "claude"),
  `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({
    args: process.argv.slice(2),
    cwd: process.cwd(),
    input,
    claudecode: process.env.CLAUDECODE ?? null,
    config: process.env.CLAUDE_CONFIG_DIR ?? null,
    marker: process.env.STUB_MARKER ?? null,
  }));
  const mode = process.env.STUB_MODE;
  const say = (event) => console.log(JSON.stringify(event));
  const result = (r, extra = {}) => say({ type: "result", result: r, ...extra });
  if (mode === "ok") {
    say({ type: "system", subtype: "init", skills: ["wiredown", "other"] });
    say({ type: "assistant", message: { content: [
      { type: "text", text: "Checking." },
      { type: "tool_use", id: "t1", name: "Bash", input: { command: "wiredown check screens.md" } },
    ] } });
    say({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t1", is_error: true, content: "Exit code 1\\nscreens.md: 1 error" },
    ] } });
    say({ type: "assistant", message: { content: [
      { type: "tool_use", id: "t2", name: "Read", input: { file_path: "out/a.png" } },
    ] } });
    say({ type: "user", message: { content: [
      { type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "an image" }, { type: "image" }] },
    ] } });
    console.log("not json");
    result("reply to: " + input, {
      is_error: false,
      total_cost_usd: 0.002,
      usage: { input_tokens: 3, cache_creation_input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 7 },
      modelUsage: { "claude-test-1": {} },
    });
  } else if (mode === "exit") {
    console.error("Not logged in. Run claude to log in.");
    process.exit(1);
  } else if (mode === "error") {
    result("There's an issue with the selected model.", { is_error: true });
    process.exit(1);
  } else if (mode === "empty") {
    result("  ");
  } else if (mode === "nonstring") {
    say({ type: "result", result: 42 });
  } else if (mode === "badcost") {
    result("fine", { total_cost_usd: "cheap" });
  } else if (mode === "noresult") {
    say({ type: "assistant", message: { content: [{ type: "text", text: "hm" }] } });
  } else if (mode === "hang") {
    setTimeout(() => {}, 60000);
  }
});
`,
);
chmodSync(join(bin, "claude"), 0o755);
afterAll(() => {
  rmSync(bin, { recursive: true, force: true });
  rmSync(cwd, { recursive: true, force: true });
});

const run = (mode: string, options: { timeoutMs?: number; tools?: string[] } = {}) =>
  runClaude("hello", {
    model: "test-model",
    timeoutMs: options.timeoutMs ?? 10_000,
    cwd,
    tools: options.tools ?? ["Bash", "Read"],
    env: {
      PATH: bin + delimiter + process.env.PATH,
      STUB_MODE: mode,
      STUB_MARKER: "kept",
      CLAUDECODE: "1",
      CLAUDE_CONFIG_DIR: "/login",
    },
  });

const logged = () =>
  JSON.parse(readFileSync(log, "utf8")) as Record<string, string | null> & { args: string[] };

describe("runClaude", () => {
  it("returns the reply, the tool calls with their results, the skills and the usage", async () => {
    const reply = await run("ok");
    expect(reply.text).toBe("reply to: hello");
    expect(reply.skills).toEqual(["wiredown", "other"]);
    expect(reply.calls).toEqual([
      {
        tool: "Bash",
        input: { command: "wiredown check screens.md" },
        output: "Exit code 1\nscreens.md: 1 error",
        isError: true,
      },
      {
        tool: "Read",
        input: { file_path: "out/a.png" },
        output: "an image\n(image)",
        isError: false,
      },
    ]);
    expect(reply.usage).toEqual({
      inputTokens: 123,
      outputTokens: 7,
      costUsd: 0.002,
      model: "claude-test-1",
    });
  });

  it("runs in the given directory as a session of its own, with only project settings", async () => {
    await run("ok");
    const { args, cwd: ranIn, input, claudecode, config, marker } = logged();
    expect(realpathSync(ranIn!)).toBe(realpathSync(cwd));
    expect(input).toBe("hello");
    expect(args).toEqual([
      "-p",
      "--model",
      "test-model",
      "--output-format",
      "stream-json",
      "--verbose",
      "--tools",
      "Bash,Read",
      "--allowedTools",
      "Bash,Read",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--no-session-persistence",
    ]);
    // the parent session's marker is dropped; the login and other variables stay
    expect(claudecode).toBeNull();
    expect(config).toBe("/login");
    expect(marker).toBe("kept");
  });

  it("gives a session without tools no tools and no allow list", async () => {
    await run("ok", { tools: [] });
    const { args } = logged();
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).not.toContain("--allowedTools");
  });

  it.each([
    ["exit", /exit 1.*Not logged in/s],
    ["error", /issue with the selected model/],
    ["empty", /empty reply/],
    ["nonstring", /non-string reply \(number\)/],
    ["badcost", /non-numeric "total_cost_usd"/],
    ["noresult", /printed no result/],
  ])("fails as a ClaudeError on %s", async (mode, message) => {
    const failure = await run(mode).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ClaudeError);
    expect((failure as Error).message).toMatch(message);
  });

  it("times out", async () => {
    await expect(run("hang", { timeoutMs: 300 })).rejects.toThrow(/timed out after 300 ms/);
  });

  it("says so when claude is not on PATH", async () => {
    const failure = runClaude("hello", {
      model: "m",
      timeoutMs: 1000,
      cwd,
      tools: [],
      command: "wiredown-no-such-claude",
    });
    await expect(failure).rejects.toThrow(/was not found on PATH/);
  });
});

describe("readTranscript", () => {
  it("leaves a call without a result empty and ignores a result without a call", () => {
    const events = parseEvents(
      [
        '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"a","name":"Bash","input":{}}]}}',
        '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"zz","content":"stray"}]}}',
        "[1, 2]",
      ].join("\n"),
    );
    expect(events).toHaveLength(2);
    expect(readTranscript(events)).toEqual({
      skills: [],
      calls: [{ tool: "Bash", input: {}, output: "", isError: false }],
    });
  });
});
