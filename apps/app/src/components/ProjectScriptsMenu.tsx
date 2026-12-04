// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Spinner, cn, focusRing } from "@repo/ui";
import { useCallback, useState } from "react";
import { type ProjectScript, type ProjectScriptIcon } from "../types.ts";

export interface ProjectScriptsMenuProps {
  readonly projectId: string;
  readonly scripts: readonly ProjectScript[];
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly onLoadScripts: () => void;
  readonly onRunScript: (scriptId: string) => void;
}

function ScriptIconGlyph({ icon }: { readonly icon: ProjectScriptIcon }) {
  switch (icon) {
    case "test":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3 shrink-0">
          <path d="M6 2.5h4M7 2.5v3.2L3.5 12a1.5 1.5 0 0 0 1.3 2.25h6.4A1.5 1.5 0 0 0 12.5 12L9 5.7V2.5" />
        </svg>
      );
    case "lint":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3 shrink-0">
          <path d="m3 8.5 3 3 7-7" />
        </svg>
      );
    case "build":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3 shrink-0">
          <path d="M8 2 13.5 5v6L8 14 2.5 11V5L8 2Z" />
          <path d="M8 8 13.5 5M8 8v6M8 8 2.5 5" />
        </svg>
      );
    case "configure":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3 shrink-0">
          <circle cx="8" cy="8" r="2.25" />
          <path d="M8 2.25v1.5M8 12.25v1.5M2.25 8h1.5M12.25 8h1.5" />
        </svg>
      );
    case "debug":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-3 shrink-0">
          <rect x="5" y="5" width="6" height="7" rx="3" />
          <path d="M5 7H2.5M13.5 7H11M5 10H2.5M13.5 10H11M6.5 3.5 5 2M9.5 3.5 11 2" />
        </svg>
      );
    case "play":
      return (
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="currentColor" className="size-3 shrink-0">
          <path d="M4.5 3.25 12.5 8l-8 4.75V3.25Z" />
        </svg>
      );
    default: {
      const exhaustive: never = icon;
      return exhaustive;
    }
  }
}

export function ProjectScriptsMenu({
  projectId,
  scripts,
  loading,
  busyAction,
  onLoadScripts,
  onRunScript,
}: ProjectScriptsMenuProps) {
  const [open, setOpen] = useState(false);

  const menuContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !open || typeof window === "undefined") return;
      const handlePointerDown = (event: MouseEvent) => {
        if (!node.contains(event.target as Node | null)) {
          setOpen(false);
        }
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          setOpen(false);
        }
      };
      window.addEventListener("mousedown", handlePointerDown);
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("mousedown", handlePointerDown);
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [open],
  );

  const runningAny = busyAction !== null && busyAction.startsWith(`run-script:${projectId}:`);

  return (
    <div ref={menuContainerRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Project scripts"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Run per-project quick scripts"
        loading={runningAny}
        className={cn(
          "min-h-11 gap-1 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
          open && "bg-foreground/10 text-foreground",
        )}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) onLoadScripts();
        }}
      >
        <span aria-hidden>▶</span>
        <span>Scripts</span>
      </Button>

      {open ? (
        <div
          role="menu"
          aria-label="Project quick scripts"
          className="absolute top-full right-0 z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-foreground/12 bg-popover/95 shadow-lg backdrop-blur-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-foreground/8 px-3 py-2">
            <span className="font-mono text-xs font-semibold text-foreground">Quick Scripts</span>
            {loading ? <Spinner size="sm" label="Loading project scripts" /> : null}
          </div>

          {scripts.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
              {loading
                ? "Discovering project scripts..."
                : "No scripts found in vibemux.json, t3.json, or package.json."}
            </div>
          ) : (
            <ul className="max-h-72 divide-y divide-foreground/8 overflow-y-auto py-1">
              {scripts.map((script) => {
                const isRunning = busyAction === `run-script:${projectId}:${script.id}`;
                return (
                  <li key={script.id} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isRunning}
                      onClick={() => {
                        setOpen(false);
                        onRunScript(script.id);
                      }}
                      className={cn(
                        focusRing,
                        "flex min-h-11 w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-foreground/8 disabled:opacity-50 sm:min-h-9",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2">
                        <span className="mt-0.5 text-muted-foreground">
                          <ScriptIconGlyph icon={script.icon} />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {script.name}
                          </span>
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {script.command}
                          </span>
                        </div>
                      </div>
                      {script.previewUrl ? (
                        <span className="shrink-0 rounded-full border border-foreground/12 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                          Preview
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
