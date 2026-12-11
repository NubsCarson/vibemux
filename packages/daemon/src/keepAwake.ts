// spec/core/ops.md, "Keep-awake sleep inhibition tracks live working sessions and active wait queues"
import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { shouldKeepAwake } from "@vibemux/core";

export interface KeepAwakeStatus {
  readonly enabled: boolean;
  readonly supported: boolean;
  readonly active: boolean;
  readonly pid: number | null;
  readonly reason: string | null;
  readonly workingSessions: number;
  readonly activeWaits: number;
  readonly since: number | null;
}

export interface KeepAwakeProcessHandle {
  readonly pid?: number;
  readonly killed?: boolean;
  readonly exitCode?: number | null;
  kill(signal?: NodeJS.Signals): boolean | void;
  once?(event: "exit" | "error", listener: () => void): unknown;
}

export type KeepAwakeSpawner = (binary: string, args: readonly string[]) => KeepAwakeProcessHandle;

export interface KeepAwakeGuardOptions {
  readonly enabled?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly caffeinatePath?: string | null;
  readonly spawner?: KeepAwakeSpawner;
  readonly now?: () => number;
}

const DEFAULT_CAFFEINATE_PATH = "/usr/bin/caffeinate";

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultSpawner(binary: string, args: readonly string[]): ChildProcess {
  return spawn(binary, [...args], {
    stdio: "ignore",
    detached: false,
  });
}

export class KeepAwakeGuard {
  private readonly platformName: NodeJS.Platform;
  private readonly caffeinatePath: string | null;
  private readonly spawner: KeepAwakeSpawner;
  private readonly now: () => number;
  private enabled: boolean;
  private workingSessions = 0;
  private activeWaits = 0;
  private child: KeepAwakeProcessHandle | null = null;
  private since: number | null = null;
  private disposed = false;
  private readonly exitListener: () => void;

  constructor(options: KeepAwakeGuardOptions = {}) {
    this.platformName = options.platform ?? process.platform;
    this.caffeinatePath =
      options.caffeinatePath !== undefined
        ? options.caffeinatePath
        : this.platformName === "darwin" && isExecutable(DEFAULT_CAFFEINATE_PATH)
          ? DEFAULT_CAFFEINATE_PATH
          : null;
    this.spawner = options.spawner ?? defaultSpawner;
    this.now = options.now ?? (() => Date.now());
    this.enabled = options.enabled ?? (this.platformName === "darwin");
    this.exitListener = () => {
      this.stopChild();
    };
    process.once("exit", this.exitListener);
  }

  isSupported(): boolean {
    return this.platformName === "darwin" && this.caffeinatePath !== null;
  }

  setEnabled(enabled: boolean): KeepAwakeStatus {
    this.enabled = enabled;
    return this.reconcile();
  }

  updateActivity(workingSessions: number, activeWaits: number): KeepAwakeStatus {
    this.workingSessions = Math.max(0, Math.floor(workingSessions));
    this.activeWaits = Math.max(0, Math.floor(activeWaits));
    return this.reconcile();
  }

  getStatus(): KeepAwakeStatus {
    const active = this.isChildAlive();
    const parts: string[] = [];
    if (this.workingSessions > 0) parts.push(`${String(this.workingSessions)} working session(s)`);
    if (this.activeWaits > 0) parts.push(`${String(this.activeWaits)} active wait(s)`);
    return {
      enabled: this.enabled,
      supported: this.isSupported(),
      active,
      pid: active && typeof this.child?.pid === "number" ? this.child.pid : null,
      reason: active && parts.length > 0 ? parts.join(", ") : null,
      workingSessions: this.workingSessions,
      activeWaits: this.activeWaits,
      since: active ? this.since : null,
    };
  }

  dispose(): void {
    this.disposed = true;
    process.off("exit", this.exitListener);
    this.stopChild();
  }

  private isChildAlive(): boolean {
    if (!this.child) return false;
    if (this.child.killed === true) return false;
    if (this.child.exitCode !== undefined && this.child.exitCode !== null) return false;
    return true;
  }

  private reconcile(): KeepAwakeStatus {
    if (this.disposed) {
      this.stopChild();
      return this.getStatus();
    }
    const wantActive = shouldKeepAwake(this.enabled, this.workingSessions, this.activeWaits) && this.isSupported();
    if (wantActive) {
      if (!this.isChildAlive() && this.caffeinatePath !== null) {
        try {
          const handle = this.spawner(this.caffeinatePath, ["-i", "-w", String(process.pid)]);
          this.child = handle;
          this.since = this.now();
          handle.once?.("exit", () => {
            if (this.child === handle) {
              this.child = null;
              this.since = null;
            }
          });
          handle.once?.("error", () => {
            if (this.child === handle) {
              this.child = null;
              this.since = null;
            }
          });
        } catch {
          this.child = null;
          this.since = null;
        }
      }
    } else {
      this.stopChild();
    }
    return this.getStatus();
  }

  private stopChild(): void {
    const current = this.child;
    this.child = null;
    this.since = null;
    if (!current) return;
    try {
      current.kill("SIGTERM");
    } catch {
      return;
    }
  }
}
