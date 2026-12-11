// spec/core/session.md, "OSC 7501 status updates require a reason when blocked and never archive directly"; spec/core/quota.md, "Rate-limited accounts enter cooldown and trigger failover or block cleanly"
import { createHash } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Duration, Effect, Fiber } from "effect";
import {
  VIBEMUX_VERSION,
  parseOsc7501,
  parseRateLimitOutput,
  scrubSecrets,
  withPtyEnvToken,
  type Osc7501Event,
  type RateLimitDetection,
  type SecretOsc7577Token,
} from "@vibemux/core";
import type { AccountRecord, HarnessId, HarnessInfo, PermissionMode } from "./types.vibe";
import { Osc7577StreamParser, type Osc7577ExtractedReport } from "./osc7577.ts";
import {
  OSC7577_TOKEN_ENV,
  generateOsc7577Token,
  generateSecretOsc7577Token,
  isValidOsc7577Token,
  sealOsc7577Token,
} from "./resume.egress.ts";

const STRIPPED_EXACT_ENV = new Set([
  "CLAUDECODE",
  "AI_AGENT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_P_FIFO",
  "VIBEMUX_TOKEN",
  OSC7577_TOKEN_ENV,
]);

const STRIPPED_PREFIX_ENV = [
  "CLAUDE_CODE_SESSION_",
  "CLAUDE_CODE_PARENT_",
  "CLAUDE_CODE_SUBAGENT_",
  "VIBEMUX_ADMIN_",
  "VIBEMUX_MCP_SECRET_",
];

const DOCKER_IMAGE_RE = /^[a-z0-9][a-z0-9._/:@-]{0,127}$/;
const RING_BUFFER_LIMIT = 131072;
const PASTE_CHUNK_BYTES = 512;
const MAX_PENDING_OSC_CHARS = 2800;
const PARTIAL_SECRET_TAIL_RE =
  /(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY[^\r\n]*|(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+|[?&](?:token|api[_-]?key|access[_-]?token)=[^&\s#'"]*|\bVIBEMUX_TOKEN\s*[:=]\s*["']?[^\r\n'",;]+|(?:sk-|vbm_|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)[A-Za-z0-9._~+/=-]*)$/i;

export class InvalidDockerImageError extends Error {
  constructor(image: string) {
    super(`Invalid Docker image reference ${JSON.stringify(image)}`);
    this.name = "InvalidDockerImageError";
  }
}

export function assertSafeDockerImage(raw: string): string {
  const trimmed = raw.trim();
  if (!DOCKER_IMAGE_RE.test(trimmed)) {
    throw new InvalidDockerImageError(raw);
  }
  return trimmed;
}

/** @throws {never} */
export function stripSensitiveEnv(baseEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (key === "VIBEMUX_TOKEN" || key.startsWith("VIBEMUX_ADMIN_") || key.startsWith("VIBEMUX_MCP_SECRET_")) continue;
    env[key] = value;
  }
  return env;
}

function sliceTailSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return "";
  let start = text.length - maxChars;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff && start + 1 < text.length) {
    start += 1;
  }
  return text.slice(start);
}

const PYTHON_PTY_SCRIPT = [
  "import fcntl, os, pty, select, signal, struct, subprocess, sys, termios, time",
  "rows = max(4, int(sys.argv[1]))",
  "cols = max(10, int(sys.argv[2]))",
  "cmd = sys.argv[3:]",
  "master_fd, slave_fd = pty.openpty()",
  "fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))",
  "def preexec():",
  "  os.setsid()",
  "  try:",
  "    fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)",
  "  except OSError:",
  "    pass",
  "proc = subprocess.Popen(cmd, stdin=slave_fd, stdout=slave_fd, stderr=slave_fd, close_fds=True, preexec_fn=preexec)",
  "os.close(slave_fd)",
  "def terminate_group():",
  "  try:",
  "    os.killpg(proc.pid, signal.SIGTERM)",
  "  except OSError:",
  "    try:",
  "      proc.terminate()",
  "    except OSError:",
  "      pass",
  "  deadline = time.monotonic() + 0.5",
  "  while proc.poll() is None and time.monotonic() < deadline:",
  "    time.sleep(0.02)",
  "  if proc.poll() is None:",
  "    try:",
  "      os.killpg(proc.pid, signal.SIGKILL)",
  "    except OSError:",
  "      try:",
  "        proc.kill()",
  "      except OSError:",
  "        pass",
  "def forward_sig(signum, _frame):",
  "  try:",
  "    os.killpg(proc.pid, signum)",
  "  except OSError:",
  "    try:",
  "      proc.terminate()",
  "    except OSError:",
  "      pass",
  "signal.signal(signal.SIGTERM, forward_sig)",
  "signal.signal(signal.SIGHUP, forward_sig)",
  "stdin_fd = sys.stdin.fileno()",
  "stdout_fd = sys.stdout.fileno()",
  "os.set_blocking(stdin_fd, False)",
  "os.set_blocking(master_fd, False)",
  "in_buf = bytearray()",
  "stdin_open = True",
  "def write_all(fd, payload):",
  "  view = memoryview(payload)",
  "  sent = 0",
  "  while sent < len(view):",
  "    try:",
  "      n = os.write(fd, view[sent:])",
  "      if n <= 0:",
  "        break",
  "      sent += n",
  "    except BlockingIOError:",
  "      select.select([], [fd], [], 0.05)",
  "    except OSError:",
  "      break",
  "while True:",
  "  watch = [master_fd]",
  "  if stdin_open:",
  "    watch.append(stdin_fd)",
  "  try:",
  "    readable, _, _ = select.select(watch, [], [], 0.05)",
  "  except (InterruptedError, OSError):",
  "    readable = []",
  "  if master_fd in readable:",
  "    try:",
  "      data = os.read(master_fd, 65536)",
  "    except OSError:",
  "      data = b''",
  "    if data:",
  "      write_all(stdout_fd, data)",
  "    elif proc.poll() is not None:",
  "      break",
  "  if stdin_open and stdin_fd in readable:",
  "    try:",
  "      chunk = os.read(stdin_fd, 65536)",
  "    except BlockingIOError:",
  "      chunk = None",
  "    except OSError:",
  "      chunk = b''",
  "    if chunk == b'':",
  "      stdin_open = False",
  "      terminate_group()",
  "    elif chunk:",
  "      in_buf.extend(chunk)",
  "      while len(in_buf) >= 5:",
  "        kind = in_buf[0]",
  "        size = struct.unpack('>I', in_buf[1:5])[0]",
  "        if len(in_buf) < 5 + size:",
  "          break",
  "        payload = bytes(in_buf[5:5 + size])",
  "        del in_buf[:5 + size]",
  "        if kind == 0:",
  "          write_all(master_fd, payload)",
  "        elif kind == 1 and len(payload) == 4:",
  "          r, c = struct.unpack('>HH', payload)",
  "          try:",
  "            fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))",
  "            os.killpg(proc.pid, signal.SIGWINCH)",
  "          except OSError:",
  "            pass",
  "  if proc.poll() is not None:",
  "    while True:",
  "      try:",
  "        tail = os.read(master_fd, 65536)",
  "      except OSError:",
  "        break",
  "      if not tail:",
  "        break",
  "      write_all(stdout_fd, tail)",
  "    break",
  "os.close(master_fd)",
  "sys.exit(proc.wait() or 0)",
].join("\n");

const trackedChildren = new Set<ChildProcess>();
let exitSweepRegistered = false;

function registerExitSweep(): void {
  if (exitSweepRegistered) return;
  exitSweepRegistered = true;
  process.once("exit", () => {
    for (const child of trackedChildren) {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill("SIGKILL");
        } catch {
          continue;
        }
      }
    }
    trackedChildren.clear();
  });
}

export class DecReplyDecoder {
  private mode: "ground" | "esc" | "csi" | "osc" | "osc_esc" = "ground";
  private params = "";
  private rows: number;
  private cols: number;
  private bracketedPaste = false;

  constructor(rows = 30, cols = 120) {
    this.rows = rows;
    this.cols = cols;
  }

  /** @throws {never} */
  isBracketedPasteEnabled(): boolean {
    return this.bracketedPaste;
  }

  /** @throws {never} */
  setSize(rows: number, cols: number): void {
    this.rows = Math.max(4, Math.floor(rows));
    this.cols = Math.max(10, Math.floor(cols));
  }

  /** @throws {never} */
  feed(chunk: string): string[] {
    const replies: string[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i] ?? "";
      const code = chunk.charCodeAt(i);
      if (this.mode === "ground") {
        if (code === 0x1b) {
          this.mode = "esc";
          this.params = "";
        }
        continue;
      }
      if (this.mode === "esc") {
        if (ch === "[") {
          this.mode = "csi";
          this.params = "";
        } else if (ch === "]") {
          this.mode = "osc";
          this.params = "";
        } else {
          this.mode = "ground";
        }
        continue;
      }
      if (this.mode === "csi") {
        if (code >= 0x40 && code <= 0x7e) {
          const reply = this.resolveCsi(this.params, ch);
          if (reply !== undefined) replies.push(reply);
          this.mode = "ground";
          this.params = "";
        } else if (this.params.length < 64) {
          this.params += ch;
        } else {
          this.mode = "ground";
          this.params = "";
        }
        continue;
      }
      if (this.mode === "osc") {
        if (code === 0x07) {
          const reply = this.resolveOsc(this.params);
          if (reply !== undefined) replies.push(reply);
          this.mode = "ground";
          this.params = "";
        } else if (code === 0x1b) {
          this.mode = "osc_esc";
        } else if (this.params.length < 64) {
          this.params += ch;
        } else {
          this.mode = "ground";
          this.params = "";
        }
        continue;
      }
      if (ch === "\\") {
        const reply = this.resolveOsc(this.params);
        if (reply !== undefined) replies.push(reply);
      }
      this.mode = "ground";
      this.params = "";
    }
    return replies;
  }

  private resolveCsi(params: string, finalChar: string): string | undefined {
    if (finalChar === "c") {
      if (params === "" || params === "0") return "\u001b[?62;22c";
      if (params === ">" || params === ">0") return "\u001b[>0;276;0c";
      return undefined;
    }
    if (finalChar === "n") {
      if (params === "5") return "\u001b[0n";
      if (params === "6") return "\u001b[1;1R";
      return undefined;
    }
    if (finalChar === "q" && (params === ">" || params === ">0")) {
      return `\u001bP>|vibemux ${VIBEMUX_VERSION}\u001b\\`;
    }
    if (finalChar === "t" && params === "18") {
      return `\u001b[8;${String(this.rows)};${String(this.cols)}t`;
    }
    if (params === "?2004" && finalChar === "h") {
      this.bracketedPaste = true;
      return undefined;
    }
    if (params === "?2004" && finalChar === "l") {
      this.bracketedPaste = false;
      return undefined;
    }
    return undefined;
  }

  private resolveOsc(payload: string): string | undefined {
    if (payload === "10;?") return "\u001b]10;rgb:e6e6/eded/f3f3\u0007";
    if (payload === "11;?") return "\u001b]11;rgb:0d0d/1111/1717\u0007";
    if (payload === "7501;?") return "\u001b]7501;ok\u001b\\";
    return undefined;
  }
}

export type TerminalKeyName =
  | "Enter"
  | "Escape"
  | "Tab"
  | "C-c"
  | "C-d"
  | "C-z"
  | "Up"
  | "Down"
  | "Left"
  | "Right"
  | "Backspace"
  | "Space";

const TERMINAL_KEY_MAP: Readonly<Record<TerminalKeyName, string>> = {
  Enter: "\r",
  Escape: "\u001b",
  Tab: "\t",
  "C-c": "\u0003",
  "C-d": "\u0004",
  "C-z": "\u001a",
  Up: "\u001b[A",
  Down: "\u001b[B",
  Right: "\u001b[C",
  Left: "\u001b[D",
  Backspace: "\u007f",
  Space: " ",
};

export const TERMINAL_KEY_NAMES: readonly TerminalKeyName[] = [
  "Enter",
  "Escape",
  "Tab",
  "C-c",
  "C-d",
  "C-z",
  "Up",
  "Down",
  "Left",
  "Right",
  "Backspace",
  "Space",
];

/** @throws {never} */
export function resolveTerminalKeyBytes(key: string): Buffer | undefined {
  if (!Object.hasOwn(TERMINAL_KEY_MAP, key)) return undefined;
  const sequence = TERMINAL_KEY_MAP[key as TerminalKeyName];
  return Buffer.from(sequence, "utf8");
}

/** @throws {never} */
export function isValidTerminalKey(key: string): boolean {
  return Object.hasOwn(TERMINAL_KEY_MAP, key);
}

/** @throws {never} */
export function splitUtf8Chunks(text: string, maxBytes = PASTE_CHUNK_BYTES): Buffer[] {
  const limit = Math.max(16, maxBytes);
  const chunks: Buffer[] = [];
  let piece = "";
  let pieceBytes = 0;
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (pieceBytes + chBytes > limit && piece.length > 0) {
      chunks.push(Buffer.from(piece, "utf8"));
      piece = ch;
      pieceBytes = chBytes;
    } else {
      piece += ch;
      pieceBytes += chBytes;
    }
  }
  if (piece.length > 0) {
    chunks.push(Buffer.from(piece, "utf8"));
  }
  return chunks;
}

/** @throws {never} */
export function sanitizePtyEnv(
  baseEnv: NodeJS.ProcessEnv,
  harness: HarnessId,
  account: AccountRecord | undefined,
  sessionId: string,
  projectId: string,
  extraEnv?: Record<string, string>,
  daemonUrl?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (STRIPPED_EXACT_ENV.has(key)) continue;
    if (STRIPPED_PREFIX_ENV.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  env.TERM = env.TERM && env.TERM !== "dumb" ? env.TERM : "xterm-256color";
  env.COLORTERM = "truecolor";
  env.VIBEMUX_SESSION = sessionId;
  env.VIBEMUX_PROJECT = projectId;
  env.VIBEMUX_SESSION_ID = sessionId;
  env.VIBEMUX_PROJECT_ID = projectId;
  if (daemonUrl && daemonUrl.length > 0) {
    env.VIBEMUX_URL = daemonUrl;
    env.VIBEMUX_MCP_PROXY_BASE = `${daemonUrl.replace(/\/+$/, "")}/mcp/up`;
  }
  if (account) {
    if (harness === "claude" && account.profileDir.length > 0) {
      env.CLAUDE_CONFIG_DIR = account.profileDir;
    } else if (harness === "codex" && account.profileDir.length > 0) {
      env.CODEX_HOME = account.profileDir;
    } else if (harness === "agy") {
      env.AGY_ACCOUNT = account.label || account.id;
      if (account.profileDir.length > 0) {
        env.AGY_CONFIG_DIR = account.profileDir;
      }
    }
  }
  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (STRIPPED_EXACT_ENV.has(key)) continue;
      if (STRIPPED_PREFIX_ENV.some((prefix) => key.startsWith(prefix))) continue;
      env[key] = value;
    }
  }
  return env;
}

function configureOpenCodeMode(env: Record<string, string>, mode: PermissionMode): void {
  if (mode !== "plan" && mode !== "auto-edits") return;
  const config: unknown = JSON.parse(env.OPENCODE_CONFIG_CONTENT || "{}");
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid OpenCode inline configuration");
  if (mode === "plan") {
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...config, default_agent: "plan" });
    return;
  }
  const permissions: readonly unknown[] = "permissions" in config && Array.isArray(config.permissions) ? config.permissions : [];
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    ...config, permissions: [{ action: "edit", resource: "*", effect: "allow" }, ...permissions],
  });
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function collectCandidateBinDirs(): string[] {
  const home = homedir();
  const dirs: string[] = [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const nvmDir = join(home, ".nvm", "versions", "node");
  if (existsSync(nvmDir)) {
    try {
      const versions = readdirSync(nvmDir).sort().reverse();
      for (const version of versions) {
        dirs.push(join(nvmDir, version, "bin"));
      }
    } catch {
      dirs.push(nvmDir);
    }
  }
  dirs.push(join(home, ".cargo", "bin"));
  const rawPath = process.env.PATH ?? "";
  for (const entry of rawPath.split(":")) {
    if (entry.length === 0 || !isAbsolute(entry)) continue;
    if (entry.includes("node_modules")) continue;
    dirs.push(entry);
  }
  return [...new Set(dirs)];
}

/** @throws {never} */
export function findExecutable(binaryName: string): string | undefined {
  if (isAbsolute(binaryName)) {
    return isExecutableFile(binaryName) ? binaryName : undefined;
  }
  for (const dir of collectCandidateBinDirs()) {
    const candidate = join(dir, binaryName);
    if (isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

function probeBinaryVersionSync(binPath: string, probePath: string): string | undefined {
  const home = homedir();
  const result = spawnSync(binPath, ["--version"], {
    encoding: "utf8",
    timeout: 1500,
    env: {
      PATH: probePath,
      HOME: home,
      USER: process.env.USER ?? "",
      LANG: "C.UTF-8",
      TERM: "dumb",
      SHELL: "/bin/sh",
    },
  });
  const combined = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
  const firstLine = combined.split(/\r?\n/).find((line) => line.trim().length > 0);
  return firstLine ? firstLine.trim().slice(0, 64) : undefined;
}

async function probeBinaryVersionAsync(binPath: string, probePath: string): Promise<string | undefined> {
  const home = homedir();
  const child = spawn(binPath, ["--version"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: probePath,
      HOME: home,
      USER: process.env.USER ?? "",
      LANG: "C.UTF-8",
      TERM: "dumb",
      SHELL: "/bin/sh",
    },
  });
  let out = "";
  const dec = new StringDecoder("utf8");
  const append = (chunk: Buffer): void => {
    if (out.length < 1024) {
      out += dec.write(chunk);
    }
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  const donePromise = new Promise<void>((resolveDone) => {
    child.once("error", () => resolveDone());
    child.once("close", () => {
      out += dec.end();
      resolveDone();
    });
  });
  const timerFiber = Effect.runFork(Effect.sleep(Duration.millis(1500)));
  const timeoutPromise = Effect.runPromise(Fiber.join(timerFiber))
    .then(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        return;
      }
    })
    .catch(() => undefined);
  await Promise.race([donePromise, timeoutPromise]);
  await Effect.runPromise(Fiber.interrupt(timerFiber));
  const firstLine = out
    .trim()
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0);
  return firstLine ? firstLine.trim().slice(0, 64) : undefined;
}

function buildProbeTargets(): readonly { readonly id: HarnessId; readonly bin: string; readonly versionProbe: boolean }[] {
  const shellBin = process.env.SHELL && isExecutableFile(process.env.SHELL) ? process.env.SHELL : "/bin/sh";
  return [
    { id: "claude", bin: "claude", versionProbe: true },
    { id: "codex", bin: "codex", versionProbe: true },
    { id: "agy", bin: "agy", versionProbe: true },
    { id: "opencode", bin: "opencode", versionProbe: true },
    { id: "shell", bin: shellBin, versionProbe: false },
    { id: "docker", bin: "docker", versionProbe: true },
  ];
}

/** @throws {never} */
export function probeHarnessesFast(): HarnessInfo[] {
  return buildProbeTargets().map((target) => {
    const resolved = findExecutable(target.bin);
    return resolved ? { id: target.id, available: true, path: resolved } : { id: target.id, available: false };
  });
}

/** @throws {never} */
export function probeHarnesses(): HarnessInfo[] {
  const probePath = collectCandidateBinDirs().join(":");
  return buildProbeTargets().map((target) => {
    const resolved = findExecutable(target.bin);
    if (!resolved) {
      return { id: target.id, available: false };
    }
    const version = target.versionProbe ? probeBinaryVersionSync(resolved, probePath) : undefined;
    return version !== undefined
      ? { id: target.id, available: true, path: resolved, version }
      : { id: target.id, available: true, path: resolved };
  });
}

export async function probeHarnessesAsync(): Promise<HarnessInfo[]> {
  const probePath = collectCandidateBinDirs().join(":");
  return Promise.all(
    buildProbeTargets().map(async (target): Promise<HarnessInfo> => {
      const resolved = findExecutable(target.bin);
      if (!resolved) {
        return { id: target.id, available: false };
      }
      const version = target.versionProbe ? await probeBinaryVersionAsync(resolved, probePath) : undefined;
      return version !== undefined
        ? { id: target.id, available: true, path: resolved, version }
        : { id: target.id, available: true, path: resolved };
    }),
  );
}

function encodePtyFrame(kind: 0 | 1, payload: Buffer): Buffer {
  const header = Buffer.allocUnsafe(5);
  header.writeUInt8(kind, 0);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

/** @throws {never} */
export function buildPermissionModeArgs(harness: HarnessId, permissionMode: PermissionMode): readonly string[] {
  if (harness === "claude") {
    if (permissionMode === "auto-edits") return ["--permission-mode", "acceptEdits"];
    if (permissionMode === "full-access") return ["--permission-mode", "bypassPermissions"];
    if (permissionMode === "plan") return ["--permission-mode", "plan"];
    return ["--permission-mode", "default"];
  }
  if (harness === "codex") {
    if (permissionMode === "auto-edits") return ["-a", "on-request", "-s", "workspace-write"];
    if (permissionMode === "full-access") return ["-a", "never", "-s", "danger-full-access"];
    if (permissionMode === "plan") return ["-a", "untrusted", "-s", "read-only"];
    return ["-a", "untrusted", "-s", "read-only"];
  }
  return [];
}

function buildCommandForHarness(
  harness: HarnessId,
  cwd: string,
  permissionMode: PermissionMode = "supervised",
  overrideCommand?: string,
  overrideArgs?: readonly string[],
  dockerImage = "alpine:latest",
  openCode?: { readonly binary?: string; readonly sessionId: string },
): { readonly command: string; readonly args: readonly string[] } {
  if (overrideCommand) {
    return { command: overrideCommand, args: overrideArgs ?? [] };
  }
  if (harness === "claude") {
    const args = overrideArgs !== undefined ? overrideArgs : buildPermissionModeArgs("claude", permissionMode);
    return { command: findExecutable("claude") ?? "claude", args };
  }
  if (harness === "codex") {
    const args = overrideArgs !== undefined ? overrideArgs : buildPermissionModeArgs("codex", permissionMode);
    return { command: findExecutable("codex") ?? "codex", args };
  }
  if (harness === "opencode") {
    const args = ["--standalone"];
    if (openCode) args.push("--session", openCode.sessionId);
    if (permissionMode === "full-access") args.push("--auto");
    return { command: openCode?.binary ?? findExecutable("opencode") ?? "opencode", args: overrideArgs ?? args };
  }
  if (harness === "agy") {
    return { command: findExecutable("agy") ?? "agy", args: overrideArgs ?? [] };
  }
  if (harness === "docker") {
    const safeImage = assertSafeDockerImage(dockerImage);
    return {
      command: findExecutable("docker") ?? "docker",
      args: [
        "run",
        "--rm",
        "-i",
        "--cap-drop=ALL",
        "-v",
        `${cwd}:/workspace`,
        "-w",
        "/workspace",
        safeImage,
        ...(overrideArgs && overrideArgs.length > 0 ? overrideArgs : ["/bin/sh"]),
      ],
    };
  }
  const defaultShell = process.env.SHELL && isExecutableFile(process.env.SHELL) ? process.env.SHELL : "/bin/sh";
  return { command: defaultShell, args: overrideArgs ?? [] };
}

export interface PtyChunkPayload {
  readonly text: string;
  readonly oscEvents: readonly Osc7501Event[];
  readonly latestOsc?: Osc7501Event;
  readonly rateLimit: RateLimitDetection;
  readonly osc7577Reports?: readonly Osc7577ExtractedReport[];
}

export interface SpawnPtyOptions {
  readonly sessionId: string;
  readonly projectId: string;
  readonly harness: HarnessId;
  readonly permissionMode?: PermissionMode;
  readonly cwd: string;
  readonly account?: AccountRecord;
  readonly cols?: number;
  readonly rows?: number;
  readonly command?: string;
  readonly args?: readonly string[];
  readonly dockerImage?: string;
  readonly usePty?: boolean;
  readonly daemonUrl?: string;
  readonly daemonDataDir: string;
  readonly openCodeBinary?: string;
  readonly extraEnv?: Record<string, string>;
  readonly osc7577Token?: SecretOsc7577Token | string;
  readonly onOutput: (payload: PtyChunkPayload) => void;
  readonly onExit: (code: number | null, signal: NodeJS.Signals | null) => void;
}

export function clampTerminalDimensions(cols: number, rows: number): { readonly cols: number; readonly rows: number } {
  const rawCols = Number.isFinite(cols) ? Math.floor(cols) : 120;
  const rawRows = Number.isFinite(rows) ? Math.floor(rows) : 30;
  return {
    cols: Math.max(20, Math.min(400, rawCols)),
    rows: Math.max(5, Math.min(200, rawRows)),
  };
}

export class PtySessionHandle {
  readonly sessionId: string;
  readonly harness: HarnessId;
  readonly pid: number | null;
  readonly usingPty: boolean;
  readonly hasOsc7577Token: boolean = true;
  private readonly child: ChildProcess;
  private readonly decoder: DecReplyDecoder;
  private readonly osc7577Parser = new Osc7577StreamParser();
  private readonly utf8Decoder = new StringDecoder("utf8");
  private readonly exitPromise: Promise<void>;
  private alive = true;
  private exited = false;
  private outputRing = "";
  private writeChain: Promise<void> = Promise.resolve();
  private pendingOscTail = "";
  private pendingSecretTail = "";
  private secretFlushFiber: Fiber.Fiber<void, never> | null = null;
  private secretFlushGen = 0;
  private readonly onOutputCallback: (payload: PtyChunkPayload) => void;

  constructor(options: SpawnPtyOptions) {
    registerExitSweep();
    this.sessionId = options.sessionId;
    this.harness = options.harness;
    this.onOutputCallback = options.onOutput;
    const rows = Math.max(4, Math.floor(options.rows ?? 30));
    const cols = Math.max(10, Math.floor(options.cols ?? 120));
    this.decoder = new DecReplyDecoder(rows, cols);

    const { command, args } = buildCommandForHarness(
      options.harness,
      options.cwd,
      options.permissionMode ?? "supervised",
      options.command,
      options.args,
      options.dockerImage,
      options.harness === "opencode" ? {
        binary: options.openCodeBinary,
        sessionId: "ses_" + createHash("sha256").update(JSON.stringify([options.daemonDataDir, options.sessionId])).digest("hex").slice(0, 26),
      } : undefined,
    );
    const env = sanitizePtyEnv(
      process.env,
      options.harness,
      options.account,
      options.sessionId,
      options.projectId,
      options.extraEnv,
      options.daemonUrl,
    );
    delete env[OSC7577_TOKEN_ENV];
    const secretOsc7577Token: SecretOsc7577Token =
      options.osc7577Token === undefined
        ? generateSecretOsc7577Token()
        : typeof options.osc7577Token === "string"
          ? isValidOsc7577Token(options.osc7577Token)
            ? sealOsc7577Token(options.osc7577Token)
            : generateSecretOsc7577Token()
          : options.osc7577Token;
    withPtyEnvToken(secretOsc7577Token, ({ OSC7577_TOKEN }) => {
      env[OSC7577_TOKEN_ENV] = isValidOsc7577Token(OSC7577_TOKEN) ? OSC7577_TOKEN : generateOsc7577Token();
    });
    if (options.harness === "opencode" && !options.command) configureOpenCodeMode(env, options.permissionMode ?? "supervised");
    const python3Path = options.usePty === false ? undefined : findExecutable("python3");
    this.usingPty = python3Path !== undefined;

    this.child =
      python3Path !== undefined
        ? spawn(python3Path, ["-u", "-c", PYTHON_PTY_SCRIPT, String(rows), String(cols), command, ...args], {
            cwd: options.cwd,
            env,
            stdio: ["pipe", "pipe", "pipe"],
          })
        : spawn(command, [...args], {
            cwd: options.cwd,
            env,
            stdio: ["pipe", "pipe", "pipe"],
          });

    this.pid = this.child.pid ?? null;
    trackedChildren.add(this.child);

    let resolveExit = (): void => undefined;
    this.exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const emitProcessed = (textSlice: string): void => {
      const oscParsed = parseOsc7501(textSlice);
      const scrubbed = scrubSecrets(oscParsed.text);
      const rateLimit = parseRateLimitOutput(scrubbed);
      if (scrubbed.length > 0) {
        this.outputRing = sliceTailSafe(this.outputRing + scrubbed, RING_BUFFER_LIMIT);
      }
      if (scrubbed.length > 0 || oscParsed.events.length > 0 || rateLimit.detected) {
        this.onOutputCallback({
          text: scrubbed,
          oscEvents: oscParsed.events,
          latestOsc: oscParsed.latest,
          rateLimit,
        });
      }
    };

    const cancelSecretTimer = (): void => {
      this.secretFlushGen += 1;
      if (this.secretFlushFiber !== null) {
        const fiber = this.secretFlushFiber;
        this.secretFlushFiber = null;
        void Effect.runPromise(Fiber.interrupt(fiber));
      }
    };

    const flushAllPending = (): void => {
      cancelSecretTimer();
      const utf8Tail = this.utf8Decoder.end();
      const osc7577Tail = this.osc7577Parser.flush();
      const combined = this.pendingSecretTail + this.pendingOscTail + osc7577Tail + utf8Tail;
      this.pendingSecretTail = "";
      this.pendingOscTail = "";
      if (combined.length > 0) {
        emitProcessed(combined);
      }
    };

    const finishOnce = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (this.exited) return;
      this.exited = true;
      flushAllPending();
      this.alive = false;
      trackedChildren.delete(this.child);
      resolveExit();
      options.onExit(code, signal);
    };

    const handleRaw = (chunk: Buffer): void => {
      const rawText = this.utf8Decoder.write(chunk);
      if (rawText.length === 0) return;
      const osc7577Feed = this.osc7577Parser.feed(rawText);
      if (osc7577Feed.reports.length > 0) {
        this.onOutputCallback({
          text: "",
          oscEvents: [],
          rateLimit: parseRateLimitOutput(""),
          osc7577Reports: osc7577Feed.reports,
        });
      }
      const visibleRaw = osc7577Feed.text;
      if (visibleRaw.length === 0) return;
      const replies = this.decoder.feed(visibleRaw);
      if (replies.length > 0) {
        this.scheduleReplies(replies);
      }
      cancelSecretTimer();
      const combined = this.pendingSecretTail + this.pendingOscTail + visibleRaw;
      this.pendingSecretTail = "";
      this.pendingOscTail = "";
      const incompleteIdx = combined.lastIndexOf("\u001b]7501;");
      let processable = combined;
      if (incompleteIdx >= 0) {
        const afterPrefix = combined.slice(incompleteIdx + 7);
        if (!afterPrefix.includes("\u0007") && !afterPrefix.includes("\u001b\\") && afterPrefix.length < MAX_PENDING_OSC_CHARS) {
          processable = combined.slice(0, incompleteIdx);
          this.pendingOscTail = combined.slice(incompleteIdx);
        }
      }
      if (this.pendingOscTail.length === 0) {
        const secretMatch = PARTIAL_SECRET_TAIL_RE.exec(processable);
        if (secretMatch && secretMatch[0].length <= 256) {
          this.pendingSecretTail = secretMatch[0];
          processable = processable.slice(0, secretMatch.index);
          const expectedGen = this.secretFlushGen;
          this.secretFlushFiber = Effect.runFork(
            Effect.sleep(Duration.millis(30)).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (this.secretFlushGen !== expectedGen) return;
                  this.secretFlushFiber = null;
                  if (this.pendingSecretTail.length > 0) {
                    const tail = this.pendingSecretTail;
                    this.pendingSecretTail = "";
                    emitProcessed(tail);
                  }
                }),
              ),
            ),
          );
        }
      }
      if (processable.length > 0) {
        emitProcessed(processable);
      }
    };

    this.child.stdout?.on("data", handleRaw);
    this.child.stderr?.on("data", handleRaw);
    this.child.on("error", () => {
      finishOnce(1, null);
    });
    this.child.on("exit", (code, signal) => {
      finishOnce(code, signal);
    });
  }

  /** @throws {never} */
  isAlive(): boolean {
    return this.alive && this.child.exitCode === null;
  }

  /** @throws {never} */
  getRecentOutput(maxChars = RING_BUFFER_LIMIT): string {
    return sliceTailSafe(this.outputRing, maxChars);
  }

  /** @throws {never} */
  seedScrollback(initialText: string): void {
    if (initialText.length === 0) return;
    this.outputRing = sliceTailSafe(scrubSecrets(initialText) + this.outputRing, RING_BUFFER_LIMIT);
  }

  /** @throws {never} */
  resize(cols: number, rows: number): { readonly cols: number; readonly rows: number } {
    const clamped = clampTerminalDimensions(cols, rows);
    if (!this.isAlive() || !this.child.stdin || this.child.stdin.destroyed) return clamped;
    this.decoder.setSize(clamped.rows, clamped.cols);
    if (!this.usingPty) return clamped;
    const payload = Buffer.allocUnsafe(4);
    payload.writeUInt16BE(clamped.rows, 0);
    payload.writeUInt16BE(clamped.cols, 2);
    this.child.stdin.write(encodePtyFrame(1, payload));
    return clamped;
  }

  /** @throws {never} */
  writeRaw(bytes: Buffer): void {
    if (!this.isAlive() || !this.child.stdin || this.child.stdin.destroyed) return;
    const wire = this.usingPty ? encodePtyFrame(0, bytes) : bytes;
    this.child.stdin.write(wire);
  }

  /** @throws {never} */
  writeRawText(text: string): void {
    if (text.length === 0) return;
    this.writeRaw(Buffer.from(text, "utf8"));
  }

  /** @throws {never} */
  sendKey(key: string): boolean {
    const bytes = resolveTerminalKeyBytes(key);
    if (!bytes || !this.isAlive()) return false;
    this.writeRaw(bytes);
    return true;
  }

  async sendText(text: string, submit = true, paste?: boolean): Promise<void> {
    const useBracketed = paste === true || (paste !== false && this.decoder.isBracketedPasteEnabled() && text.length > 0);
    const task = async (): Promise<void> => {
      if (!this.isAlive()) return;
      const cleaned = useBracketed ? text.replaceAll("\u001b[201~", "") : text;
      const chunks = splitUtf8Chunks(cleaned, PASTE_CHUNK_BYTES);
      if (useBracketed) {
        this.writeRaw(Buffer.from("\u001b[200~", "utf8"));
      }
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk) this.writeRaw(chunk);
        if (i + 1 < chunks.length) {
          await Effect.runPromise(Effect.sleep(Duration.millis(8)));
        }
      }
      if (useBracketed) {
        this.writeRaw(Buffer.from("\u001b[201~", "utf8"));
      }
      if (submit) {
        if (useBracketed) {
          await Effect.runPromise(Effect.sleep(Duration.millis(120)));
          this.writeRaw(Buffer.from("\r", "utf8"));
        } else {
          this.writeRaw(Buffer.from("\n", "utf8"));
        }
      }
    };
    const next = this.writeChain.then(task, task);
    this.writeChain = next;
    await next;
  }

  async stop(graceMs = 1200): Promise<void> {
    if (!this.isAlive()) return;
    try {
      this.child.kill("SIGTERM");
    } catch {
      this.alive = false;
      return;
    }
    const timerFiber = Effect.runFork(Effect.sleep(Duration.millis(Math.max(50, graceMs))));
    const timerDone = Effect.runPromise(Fiber.join(timerFiber)).catch(() => undefined);
    await Promise.race([this.exitPromise, timerDone]);
    await Effect.runPromise(Fiber.interrupt(timerFiber));
    if (this.isAlive()) {
      try {
        this.child.kill("SIGKILL");
      } catch {
        this.alive = false;
      }
      const killFiber = Effect.runFork(Effect.sleep(Duration.millis(300)));
      const killDone = Effect.runPromise(Fiber.join(killFiber)).catch(() => undefined);
      await Promise.race([this.exitPromise, killDone]);
      await Effect.runPromise(Fiber.interrupt(killFiber));
    }
    this.alive = false;
    trackedChildren.delete(this.child);
  }

  private scheduleReplies(replies: readonly string[]): void {
    const payload = Buffer.from(replies.join(""), "utf8");
    Effect.runFork(
      Effect.sleep(Duration.millis(1)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            this.writeRaw(payload);
          }),
        ),
      ),
    );
  }
}
