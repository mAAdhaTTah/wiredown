import { spawn } from "node:child_process";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  model?: string;
}

/** One tool call of the session, with what the tool answered. */
export interface ToolCall {
  tool: string;
  input: Record<string, unknown>;
  /** The tool's result as text; images are named, not included. */
  output: string;
  /** A failed call; for Bash, a non-zero exit. */
  isError: boolean;
}

export interface ClaudeRun {
  /** The final reply. */
  text: string;
  calls: ToolCall[];
  /** Skills the session loaded, as its first event lists them. */
  skills: string[];
  usage: Usage;
}

export interface ClaudeOptions {
  model: string;
  timeoutMs: number;
  /** The session's working directory. */
  cwd: string;
  /** Built-in tools the session gets, all allowed without asking; none leaves text only. */
  tools: string[];
  /** Replaces Claude Code's system prompt. */
  systemPrompt?: string;
  /** The executable; found on PATH. */
  command?: string;
  /** Extra environment, e.g. the PATH that holds wiredown. */
  env?: NodeJS.ProcessEnv;
}

/** A failed call: non-zero exit, timeout, an error result or an empty reply. */
export class ClaudeError extends Error {}

/**
 * Print mode with a transcript (one JSON event per line). Only the project's
 * own settings and skills load: no user settings, plugins, hooks or MCP
 * servers, so the session sees what its directory holds and nothing of the
 * machine it runs on. The subscription login is used as is; nothing here
 * needs an API key.
 */
export const claudeArgs = ({
  model,
  tools,
  systemPrompt,
}: Pick<ClaudeOptions, "model" | "tools" | "systemPrompt">) => [
  "-p",
  "--model",
  model,
  "--output-format",
  "stream-json",
  "--verbose",
  "--tools",
  tools.join(","),
  ...(tools.length ? ["--allowedTools", tools.join(",")] : []),
  "--strict-mcp-config",
  "--setting-sources",
  "project",
  "--no-session-persistence",
  ...(systemPrompt === undefined ? [] : ["--system-prompt", systemPrompt]),
];

// Variables that tie a process to the Claude Code session that started it.
// The nested call must be a session of its own; CLAUDE_CONFIG_DIR (the
// login) stays.
const PARENT_SESSION = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_AGENT_SDK_VERSION",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
  "AI_AGENT",
];

const tail = (text: string) => text.trim().split("\n").slice(-5).join("\n");

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An optional number field; anything else but absence is a malformed result. */
function count(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ClaudeError(`claude -p's result has a non-numeric "${key}"`);
  }
  return value;
}

/** The reply and usage in the final `result` event, its fields validated. */
function readResult(json: Record<string, unknown>): Pick<ClaudeRun, "text" | "usage"> {
  if (typeof json.result !== "string") {
    throw new ClaudeError(
      json.result === undefined
        ? "claude -p's result has no reply text"
        : `claude -p's result has a non-string reply (${typeof json.result})`,
    );
  }
  if (!json.result.trim()) throw new ClaudeError("claude -p returned an empty reply");
  if (json.usage !== undefined && !isRecord(json.usage)) {
    throw new ClaudeError('claude -p\'s result has a malformed "usage"');
  }
  const u = json.usage ?? {};
  const cost = count(json, "total_cost_usd");
  const models = isRecord(json.modelUsage) ? Object.keys(json.modelUsage) : [];
  return {
    text: json.result,
    usage: {
      inputTokens:
        (count(u, "input_tokens") ?? 0) +
        (count(u, "cache_creation_input_tokens") ?? 0) +
        (count(u, "cache_read_input_tokens") ?? 0),
      outputTokens: count(u, "output_tokens") ?? 0,
      ...(cost !== undefined ? { costUsd: cost } : {}),
      ...(models.length ? { model: models.join(", ") } : {}),
    },
  };
}

/** A tool result's content as text: a string, or blocks of text and images. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) =>
      isRecord(block) ? (typeof block.text === "string" ? block.text : `(${block.type})`) : "",
    )
    .join("\n");
}

const blocks = (event: Record<string, unknown>): Record<string, unknown>[] =>
  isRecord(event.message) && Array.isArray(event.message.content)
    ? event.message.content.filter(isRecord)
    : [];

/** The events of a `--output-format stream-json` session; lines that are not JSON objects are skipped. */
export function parseEvents(stdout: string): Record<string, unknown>[] {
  return stdout.split("\n").flatMap((line) => {
    try {
      const json: unknown = JSON.parse(line);
      return isRecord(json) ? [json] : [];
    } catch {
      return [];
    }
  });
}

/** The session's loaded skills and its tool calls, each with its result, in order. */
export function readTranscript(
  events: Record<string, unknown>[],
): Pick<ClaudeRun, "calls" | "skills"> {
  const calls: ToolCall[] = [];
  const byId = new Map<unknown, ToolCall>();
  let skills: string[] = [];
  for (const event of events) {
    if (event.type === "system" && event.subtype === "init" && Array.isArray(event.skills)) {
      skills = event.skills.filter((s) => typeof s === "string");
    }
    for (const block of blocks(event)) {
      if (event.type === "assistant" && block.type === "tool_use") {
        const call = {
          tool: String(block.name),
          input: isRecord(block.input) ? block.input : {},
          output: "",
          isError: false,
        };
        calls.push(call);
        byId.set(block.id, call);
      } else if (event.type === "user" && block.type === "tool_result") {
        const call = byId.get(block.tool_use_id);
        if (!call) continue;
        call.output = resultText(block.content);
        call.isError = block.is_error === true;
      }
    }
  }
  return { calls, skills };
}

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Run the child to its end; rejects only when it can't start. */
function spawnClaude(
  command: string,
  args: string[],
  prompt: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
) {
  return new Promise<Exit>((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
    child.stdin.on("error", () => {}); // a child that exits early closes stdin
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        new ClaudeError(
          error.code === "ENOENT" || error.code === "EACCES"
            ? `"${command}" was not found on PATH or is not executable (${error.code}); ` +
                "install Claude Code and log in"
            : `could not start "${command}": ${error.message}`,
        ),
      );
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
    child.stdin.end(prompt);
  });
}

/**
 * Run one prompt through `claude -p` in `cwd`, the prompt on stdin, and
 * return its reply with every tool call it made. Every failure is a
 * ClaudeError.
 */
export async function runClaude(prompt: string, options: ClaudeOptions): Promise<ClaudeRun> {
  const { timeoutMs, cwd, command = "claude" } = options;
  const env = { ...process.env, ...options.env };
  for (const name of PARENT_SESSION) delete env[name];
  let exit: Exit;
  try {
    exit = await spawnClaude(command, claudeArgs(options), prompt, cwd, env, timeoutMs);
  } catch (error) {
    throw error instanceof ClaudeError ? error : new ClaudeError(String(error));
  }
  if (exit.timedOut) throw new ClaudeError(`claude -p timed out after ${timeoutMs} ms`);
  const events = parseEvents(exit.stdout);
  const result = events.filter((event) => event.type === "result").at(-1);
  if (exit.code !== 0 || result?.is_error === true) {
    const why =
      (typeof result?.result === "string" && result.result) ||
      tail(exit.stderr) ||
      tail(exit.stdout) ||
      `signal ${exit.signal}`;
    throw new ClaudeError(`claude -p failed (exit ${exit.code}): ${why}`);
  }
  if (!result) throw new ClaudeError(`claude -p printed no result: ${tail(exit.stdout)}`);
  return { ...readResult(result), ...readTranscript(events) };
}
