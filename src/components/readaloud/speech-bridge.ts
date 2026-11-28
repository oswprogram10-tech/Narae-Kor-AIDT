// 낭독 도우미 앱이 웹 화면에 열어 주는 window.naraeSpeech 의 모양(필요한 부분만).
// 앱 쪽 정의(apps/reader-win/src/lib/api.ts)를 가져오지 않고 같은 모양으로 따로 적었다.
import type { SpeechDtype } from "@/core/speech";

export interface NaraeSpeechModelStatus {
  id: string;
  tier: number;
  dtypes: SpeechDtype[];
  /** 앱에 설치된 형식 */
  installed: SpeechDtype[];
}

export interface NaraeSpeechTranscribeResult {
  text: string;
  /** 인식에 걸린 시간(초) */
  seconds: number;
  rtf: number;
  device: string;
  dtype: SpeechDtype;
}

export interface NaraeSpeechBridge {
  info(): Promise<{ logicalCores?: number; ramGB?: number; gpu?: string[] }>;
  models(): Promise<NaraeSpeechModelStatus[]>;
  transcribe(audio16k: Float32Array, opts: { modelId: string; dtype?: SpeechDtype; device?: "auto" | "cpu" | "dml" }): Promise<NaraeSpeechTranscribeResult>;
}

/** 앱 안이면 다리 객체, 아니면 null */
export function getNaraeSpeech(): NaraeSpeechBridge | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { naraeSpeech?: Partial<NaraeSpeechBridge> }).naraeSpeech;
  return b && typeof b.models === "function" && typeof b.transcribe === "function" ? (b as NaraeSpeechBridge) : null;
}
