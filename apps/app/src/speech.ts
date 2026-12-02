// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

interface SpeechAlternativeLike {
  readonly transcript: string;
}

interface SpeechResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: SpeechAlternativeLike | undefined;
}

interface SpeechResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechResultLike | undefined;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex?: number;
  readonly results: SpeechResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
  readonly SpeechRecognition?: SpeechRecognitionConstructor;
  readonly webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export interface SpeechDictationHandle {
  readonly stop: () => void;
}

export interface StartSpeechDictationOptions {
  readonly onTranscript: (text: string) => void;
  readonly onEnd: () => void;
  readonly onError: (reason: string) => void;
}

function getSpeechConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const win = window as WindowWithSpeech;
  if (typeof win.SpeechRecognition === "function") return win.SpeechRecognition;
  if (typeof win.webkitSpeechRecognition === "function") return win.webkitSpeechRecognition;
  return null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechConstructor() !== null;
}

export function startSpeechDictation(options: StartSpeechDictationOptions): SpeechDictationHandle | null {
  const Ctor = getSpeechConstructor();
  if (!Ctor) return null;
  try {
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
    recognition.onresult = (event) => {
      const startIndex = event.resultIndex ?? 0;
      const parts: string[] = [];
      for (let i = startIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const first = result?.[0];
        if (first && first.transcript.trim().length > 0) {
          parts.push(first.transcript.trim());
        }
      }
      if (parts.length > 0) {
        options.onTranscript(parts.join(" "));
      }
    };
    recognition.onerror = (event) => {
      options.onError(event.error || "Speech recognition error");
    };
    recognition.onend = () => {
      options.onEnd();
    };
    recognition.start();
    return {
      stop: () => {
        try {
          recognition.stop();
        } catch {
          options.onEnd();
        }
      },
    };
  } catch {
    options.onEnd();
    return null;
  }
}
