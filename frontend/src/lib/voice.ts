import { isValidCombo, matchesBinding } from "./keybindings";

/** Minimal browser speech types; the Web Speech API is not in plain DOM types. */
type SpeechRecognitionResultLike = {
  0?: { transcript?: string };
  isFinal?: boolean;
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechRecognitionResultLike };
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
};

export type DictationHandle = {
  stop: () => void;
};

/** Starts browser dictation. Returns null when the browser has no support. */
export function startDictation(
  onText: (text: string, final: boolean) => void,
  onEnd: () => void,
): DictationHandle | null {
  if (typeof window === "undefined") return null;
  const speech = window as SpeechWindow;
  const Ctor = speech.SpeechRecognition ?? speech.webkitSpeechRecognition;
  if (!Ctor) return null;
  const recognition = new Ctor();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = typeof navigator !== "undefined" ? navigator.language || "en-US" : "en-US";
  let settled = "";
  let active = true;
  const finish = () => {
    if (!active) return;
    active = false;
    onEnd();
  };
  recognition.onresult = (event) => {
    if (!active) return;
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const piece = event.results[i]?.[0]?.transcript ?? "";
      if (event.results[i]?.isFinal) settled += piece;
      else interim += piece;
    }
    onText(`${settled}${interim}`, interim.length === 0);
  };
  recognition.onerror = finish;
  recognition.onend = finish;
  try {
    recognition.start();
  } catch {
    return null;
  }
  return {
    stop: () => {
      if (!active) return;
      active = false;
      try {
        recognition.abort();
      } catch {
        // Recognition may already be stopped.
      }
    },
  };
}

/** Speaks a reply with the platform speech engine when it is available. */
export function speakText(text: string, voice?: string): void {
  if (
    typeof window === "undefined" ||
    typeof window.speechSynthesis === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined"
  )
    return;
  const clean = text
    .replace(/```[\s\S]*?```/g, " code block ")
    .replace(/[#*_`>~[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
  if (!clean) return;
  const utterance = new SpeechSynthesisUtterance(clean);
  if (voice) {
    const match = window.speechSynthesis.getVoices().find((item) => item.name === voice);
    if (match) utterance.voice = match;
  }
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}

/** Matches a key combo for dictation shortcuts; "Mod+Shift+V" style. */
export function matchesDictationKey(event: KeyboardEvent, combo: string): boolean {
  if (!isValidCombo(combo)) return false;
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey
  ) {
    return false;
  }
  return matchesBinding(event, combo);
}
