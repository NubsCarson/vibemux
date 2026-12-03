// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { cn } from "@repo/ui";
import { memo, useCallback, useRef } from "react";
import {
  type ControlPlaneState,
  type ControlPlaneStore,
  resolveSessionTerminalOutput,
} from "../controlPlaneStore.ts";
import { readDocumentTerminalAppearance } from "../terminalTheme.ts";
import { type ActionResult } from "../types.ts";

export interface InteractiveTerminalPaneProps {
  readonly sessionId: string;
  readonly store: ControlPlaneStore;
  readonly alive: boolean;
  readonly fontSize?: number;
  readonly ariaLabel?: string;
  readonly onRawInput?: (text: string) => Promise<ActionResult>;
}

function readSessionOutputSnapshot(
  state: ControlPlaneState,
  sessionId: string,
): {
  readonly text: string;
  readonly bufferVersion: number;
  readonly lastDelta: string;
  readonly replaced: boolean;
} {
  const entry = state.streamBuffers[sessionId];
  const session = state.snapshot.connected
    ? state.snapshot.sessions.find((item) => item.id === sessionId)
    : undefined;
  const text = session
    ? resolveSessionTerminalOutput(state, session)
    : (entry?.text ?? "");
  return {
    text,
    bufferVersion: entry?.version ?? 0,
    lastDelta: entry?.lastDelta ?? "",
    replaced: entry?.replaced ?? false,
  };
}

export const InteractiveTerminalPane = memo(function InteractiveTerminalPane({
  sessionId,
  store,
  alive,
  fontSize = 13,
  ariaLabel = "Interactive VT100 terminal",
  onRawInput,
}: InteractiveTerminalPaneProps) {
  const dimLabelRef = useRef<HTMLSpanElement | null>(null);

  const terminalHostRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof window === "undefined" || !node.isConnected) return;
      let disposed = false;
      const appearance = readDocumentTerminalAppearance();
      const terminal = new Terminal({
        cursorBlink: true,
        convertEol: true,
        scrollback: 5000,
        fontSize,
        ...(appearance.fontFamily ? { fontFamily: appearance.fontFamily } : {}),
        theme: appearance.theme,
      });
      const fitAddon = new FitAddon();
      terminal.loadAddon(fitAddon);
      terminal.open(node);

      let lastCols = 0;
      let lastRows = 0;

      const syncDimensions = () => {
        if (disposed || !node.isConnected || node.clientWidth < 16 || node.clientHeight < 16) return;
        try {
          fitAddon.fit();
        } catch {
          return;
        }
        if (disposed) return;
        const cols = terminal.cols;
        const rows = terminal.rows;
        if (cols > 0 && rows > 0 && (cols !== lastCols || rows !== lastRows)) {
          lastCols = cols;
          lastRows = rows;
          if (dimLabelRef.current) {
            dimLabelRef.current.textContent = `VT100 interactive · ${cols}×${rows}`;
          }
          void store.resizeSession(sessionId, cols, rows);
        }
      };

      const initial = readSessionOutputSnapshot(store.getSnapshot(), sessionId);
      let lastWrittenText = initial.text;
      let lastBufferVersion = initial.bufferVersion;
      if (initial.text.length > 0) {
        terminal.write(initial.text);
      }

      syncDimensions();

      const dataDisposable = terminal.onData((data) => {
        if (disposed) return;
        if (onRawInput) {
          void onRawInput(data);
        } else {
          void store.sendRawInput(sessionId, data);
        }
      });

      const unsubscribeStore = store.subscribe(() => {
        if (disposed) return;
        const next = readSessionOutputSnapshot(store.getSnapshot(), sessionId);
        if (next.bufferVersion > 0 && next.bufferVersion !== lastBufferVersion) {
          lastBufferVersion = next.bufferVersion;
          if (next.replaced) {
            terminal.reset();
            if (next.text.length > 0) terminal.write(next.text);
          } else if (next.lastDelta.length > 0) {
            terminal.write(next.lastDelta);
          }
          lastWrittenText = next.text;
          return;
        }
        if (next.text === lastWrittenText) return;
        if (next.text.startsWith(lastWrittenText)) {
          const delta = next.text.slice(lastWrittenText.length);
          if (delta.length > 0) terminal.write(delta);
        } else {
          terminal.reset();
          if (next.text.length > 0) terminal.write(next.text);
        }
        lastWrittenText = next.text;
      });

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(() => {
          syncDimensions();
        });
        resizeObserver.observe(node);
      }

      const applyThemeUpdate = () => {
        if (disposed) return;
        const updated = readDocumentTerminalAppearance();
        terminal.options.theme = updated.theme;
        if (updated.fontFamily) terminal.options.fontFamily = updated.fontFamily;
      };

      const darkMediaQuery =
        typeof window.matchMedia === "function"
          ? window.matchMedia("(prefers-color-scheme: dark)")
          : null;
      if (typeof darkMediaQuery?.addEventListener === "function") {
        darkMediaQuery.addEventListener("change", applyThemeUpdate);
      }

      let classObserver: MutationObserver | null = null;
      if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
        classObserver = new MutationObserver(applyThemeUpdate);
        classObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["class"],
        });
      }

      return () => {
        disposed = true;
        unsubscribeStore();
        resizeObserver?.disconnect();
        classObserver?.disconnect();
        if (typeof darkMediaQuery?.removeEventListener === "function") {
          darkMediaQuery.removeEventListener("change", applyThemeUpdate);
        }
        dataDisposable.dispose();
        terminal.dispose();
        if (dimLabelRef.current) {
          dimLabelRef.current.textContent = "VT100 interactive";
        }
      };
    },
    [fontSize, onRawInput, sessionId, store],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div
        role="region"
        aria-label={ariaLabel}
        className="min-h-0 flex-1 overflow-hidden px-3 py-2"
      >
        <div ref={terminalHostRef} className="size-full min-h-48 max-w-full overflow-hidden" />
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-foreground/8 px-4 py-1 font-mono text-xs text-muted-foreground/70 sm:px-6">
        <span ref={dimLabelRef} className="tabular-nums">
          VT100 interactive
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              alive ? "bg-ok/80" : "bg-muted-foreground/50",
            )}
          />
          <span>{alive ? "PTY live" : "Session halted"}</span>
        </span>
      </div>
    </div>
  );
});
