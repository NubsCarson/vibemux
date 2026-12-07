// spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Button, Input, Spinner, cn, focusRing } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type VoiceCleanupRule,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceEngineMode,
  type VoiceHistoryEntry,
  formatShortTime,
} from "../types.ts";

export interface VoiceSettingsPopoverProps {
  readonly config: VoiceEngineConfigResponse | null;
  readonly configLoading: boolean;
  readonly history: readonly VoiceHistoryEntry[];
  readonly historyLoading: boolean;
  readonly onUpdateConfig: (patch: VoiceEngineConfigPatch) => void | Promise<void>;
  readonly onSearchHistory: (query: string) => void | Promise<void>;
  readonly onInsertHistoryText: (text: string) => void;
  readonly onClose: () => void;
}

const ENGINE_OPTIONS: readonly {
  readonly id: VoiceEngineMode;
  readonly label: string;
}[] = [
  { id: "native", label: "Native" },
  { id: "hex-local", label: "Local Hex (Metal)" },
  { id: "bluebox", label: "Bluebox" },
];

function EngineSelectorRow({
  config,
  disabled,
  onSelect,
}: {
  readonly config: VoiceEngineConfigResponse | null;
  readonly disabled: boolean;
  readonly onSelect: (engine: VoiceEngineMode) => void;
}) {
  const activeEngine: VoiceEngineMode = config?.engine ?? "native";
  const hexAvailable = config?.hexAvailable === true;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">Transcription Engine</span>
        {config?.model ? (
          <span className="truncate font-mono text-xs text-muted-foreground/80">
            {config.model}
          </span>
        ) : null}
      </div>
      <div
        role="group"
        aria-label="Voice transcription engine"
        className="grid grid-cols-3 gap-1 rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
      >
        {ENGINE_OPTIONS.map((opt) => {
          const isHexDisabled = opt.id === "hex-local" && !hexAvailable;
          const active = activeEngine === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              disabled={disabled || isHexDisabled}
              title={
                isHexDisabled
                  ? "Local Hex CLI not detected on this machine"
                  : `Use ${opt.label} voice engine`
              }
              onClick={() => {
                if (!active) onSelect(opt.id);
              }}
              className={cn(
                focusRing,
                "min-h-8 rounded-md px-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                active
                  ? "bg-card/95 text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function VocabularyAndRulesSection({
  vocabulary,
  cleanupRules,
  disabled,
  onUpdateConfig,
}: {
  readonly vocabulary: readonly string[];
  readonly cleanupRules: readonly VoiceCleanupRule[];
  readonly disabled: boolean;
  readonly onUpdateConfig: (patch: VoiceEngineConfigPatch) => void | Promise<void>;
}) {
  const [termInput, setTermInput] = useState("");
  const [findInput, setFindInput] = useState("");
  const [replaceInput, setReplaceInput] = useState("");

  function handleAddTerm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = termInput.trim();
    if (!trimmed || vocabulary.includes(trimmed)) return;
    void onUpdateConfig({ vocabulary: [...vocabulary, trimmed] });
    setTermInput("");
  }

  function handleAddRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const find = findInput.trim();
    const replace = replaceInput.trim();
    if (!find || !replace) return;
    void onUpdateConfig({ cleanupRules: [...cleanupRules, { find, replace }] });
    setFindInput("");
    setReplaceInput("");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">Custom Coding Vocabulary</span>
        <form onSubmit={handleAddTerm} className="flex items-center gap-1.5">
          <Input
            aria-label="Add vocabulary term"
            value={termInput}
            disabled={disabled}
            onChange={(event) => setTermInput(event.target.value)}
            placeholder="e.g. vibemux, Effect, xterm..."
            className="h-8 min-w-0 flex-1 rounded-lg font-mono text-xs"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={disabled || termInput.trim().length === 0}
            className="h-8 shrink-0 rounded-lg px-2.5 text-xs"
          >
            Add
          </Button>
        </form>
        {vocabulary.length > 0 ? (
          <ul aria-label="Vocabulary terms" className="flex flex-wrap gap-1.5 pt-0.5">
            {vocabulary.map((term) => (
              <li
                key={term}
                className="inline-flex items-center gap-1 rounded-full border border-foreground/12 bg-foreground/5 py-0.5 pr-1.5 pl-2.5 font-mono text-xs text-foreground"
              >
                <span>{term}</span>
                <button
                  type="button"
                  aria-label={`Remove vocabulary term ${term}`}
                  disabled={disabled}
                  onClick={() => {
                    void onUpdateConfig({
                      vocabulary: vocabulary.filter((item) => item !== term),
                    });
                  }}
                  className={cn(
                    focusRing,
                    "inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-destructive",
                  )}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No custom vocabulary terms yet.</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-foreground/8 pt-2.5">
        <span className="text-xs font-medium text-muted-foreground">Cleanup Replacement Rules</span>
        <form onSubmit={handleAddRule} className="flex items-center gap-1.5">
          <Input
            aria-label="Cleanup rule find"
            value={findInput}
            disabled={disabled}
            onChange={(event) => setFindInput(event.target.value)}
            placeholder="Spoken phrase..."
            className="h-8 min-w-0 flex-1 rounded-lg font-mono text-xs"
          />
          <Input
            aria-label="Cleanup rule replace"
            value={replaceInput}
            disabled={disabled}
            onChange={(event) => setReplaceInput(event.target.value)}
            placeholder="Replacement..."
            className="h-8 min-w-0 flex-1 rounded-lg font-mono text-xs"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={disabled || findInput.trim().length === 0 || replaceInput.trim().length === 0}
            className="h-8 shrink-0 rounded-lg px-2.5 text-xs"
          >
            Add Rule
          </Button>
        </form>
        {cleanupRules.length > 0 ? (
          <ul aria-label="Cleanup rules" className="flex flex-col gap-1 pt-0.5">
            {cleanupRules.map((rule) => (
              <li
                key={`${rule.find}:${rule.replace}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-foreground/10 bg-foreground/4 px-2.5 py-1 font-mono text-xs"
              >
                <span className="min-w-0 truncate text-foreground">
                  <span className="text-muted-foreground">{rule.find}</span>
                  <span className="mx-1.5 text-muted-foreground/60">→</span>
                  <span>{rule.replace}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove cleanup rule ${rule.find}`}
                  disabled={disabled}
                  onClick={() => {
                    void onUpdateConfig({
                      cleanupRules: cleanupRules.filter(
                        (item) => item.find !== rule.find || item.replace !== rule.replace,
                      ),
                    });
                  }}
                  className={cn(
                    focusRing,
                    "shrink-0 rounded-full px-1.5 text-muted-foreground hover:bg-foreground/10 hover:text-destructive",
                  )}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No cleanup replacement rules configured.</p>
        )}
      </div>
    </div>
  );
}

export function VoiceSettingsPopover({
  config,
  configLoading,
  history,
  historyLoading,
  onUpdateConfig,
  onSearchHistory,
  onInsertHistoryText,
  onClose,
}: VoiceSettingsPopoverProps) {
  const [tab, setTab] = useState<"settings" | "history">("settings");
  const [historyQuery, setHistoryQuery] = useState("");

  return (
    <section
      aria-label="Voice engine and history settings"
      data-testid="voice-settings-popover"
      className="mb-2 flex flex-col gap-3 rounded-xl border border-foreground/12 bg-popover/95 p-3 shadow-lg backdrop-blur-xl"
    >
      <div className="flex items-center justify-between gap-2 border-b border-foreground/8 pb-2">
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-foreground/10 bg-foreground/5 p-0.5">
          <button
            type="button"
            aria-pressed={tab === "settings"}
            onClick={() => setTab("settings")}
            className={cn(
              focusRing,
              "min-h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
              tab === "settings"
                ? "bg-card/95 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Engine & Vocab
          </button>
          <button
            type="button"
            aria-pressed={tab === "history"}
            onClick={() => {
              setTab("history");
              void onSearchHistory(historyQuery);
            }}
            className={cn(
              focusRing,
              "min-h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
              tab === "history"
                ? "bg-card/95 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            History ({history.length})
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {configLoading || historyLoading ? (
            <Spinner size="sm" label="Loading voice settings" />
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close voice settings"
            className="size-7 rounded-lg p-0 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
            onClick={onClose}
          >
            ×
          </Button>
        </div>
      </div>

      {tab === "settings" ? (
        <div className="flex flex-col gap-3">
          <EngineSelectorRow
            config={config}
            disabled={configLoading}
            onSelect={(engine) => {
              void onUpdateConfig({ engine });
            }}
          />
          <VocabularyAndRulesSection
            vocabulary={config?.vocabulary ?? []}
            cleanupRules={config?.cleanupRules ?? []}
            disabled={configLoading}
            onUpdateConfig={onUpdateConfig}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Input
            aria-label="Search dictation history"
            value={historyQuery}
            onChange={(event) => {
              const next = event.target.value;
              setHistoryQuery(next);
              void onSearchHistory(next);
            }}
            placeholder="Search 7-day dictation history..."
            className="h-8 rounded-lg text-xs"
          />
          {history.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {historyLoading ? "Searching dictation history..." : "No dictation history found."}
            </p>
          ) : (
            <ul
              aria-label="Dictation history"
              className="flex max-h-48 flex-col divide-y divide-foreground/8 overflow-y-auto"
            >
              {history.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-words text-xs text-foreground">{entry.text}</span>
                    <span className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                      <span>{entry.engine}</span>
                      {entry.createdAt > 0 ? <span>· {formatShortTime(entry.createdAt)}</span> : null}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Insert transcript ${entry.id}`}
                    className="h-7 shrink-0 rounded-lg px-2.5 text-xs"
                    onClick={() => onInsertHistoryText(entry.text)}
                  >
                    Insert
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
