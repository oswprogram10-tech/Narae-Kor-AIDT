// 과제 종류별 교사 설정(assignments.settings). 순수 함수라 서버·화면·시험에서 함께 쓴다.
import { getReadAloudPassage } from "@/core/readaloud";
import { DEBATE_STEPS, PRESENTATION_SECONDS_DEFAULT, PRESENTATION_SECONDS_MAX, PRESENTATION_SECONDS_MIN, debateSteps } from "@/core/speaking";

/** 토론 과제: 단계 id → 초(30~300). 적은 단계만 들어 있다. 발표 준비: 목표 시간(초, 60~300). */
export interface AssignmentSettings {
  debateSeconds?: Record<string, number>;
  presentationSeconds?: number;
  /** 낭독 유창성: 읽을 글 id(1~2개)와 음성 인식 단계(auto = 기기에 맞게 자동) */
  readAloud?: ReadAloudSettings;
}

/** 3 = 가장 정확하게(낭독 도우미 앱이 깔린 교사 기기에서만, 그 밖에는 가능한 가장 높은 단계) */
export type ReadAloudAsrTier = "auto" | 1 | 2 | 3;
export interface ReadAloudSettings {
  passageIds: string[];
  asrTier: ReadAloudAsrTier;
}

export const READ_ALOUD_MAX_PASSAGES = 2;

/**
 * 밖에서 들어온 값(저장된 값 포함)을 안전한 토론 시간 설정으로 고친다.
 * 알 수 없는 단계 id·숫자가 아닌 값은 버리고, 나머지는 debateSteps로 30~300초로 자른다. 쓸 값이 없으면 undefined.
 */
export function cleanDebateSeconds(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const given: Record<string, number> = {};
  for (const step of DEBATE_STEPS) {
    const v = (raw as Record<string, unknown>)[step.id];
    if (typeof v === "number" && Number.isFinite(v)) given[step.id] = v;
  }
  if (Object.keys(given).length === 0) return undefined;
  const clamped = debateSteps(given);
  const out: Record<string, number> = {};
  for (const s of clamped) if (s.id in given) out[s.id] = s.seconds;
  return out;
}

/** 저장된 설정에서 토론 시간만 안전하게 꺼낸다. */
export function debateSecondsOf(settings: unknown): Record<string, number> | undefined {
  if (!settings || typeof settings !== "object") return undefined;
  return cleanDebateSeconds((settings as AssignmentSettings).debateSeconds);
}

/** 밖에서 들어온 발표 목표 시간(초)을 60~300초 정수로 자른다. 숫자가 아니면 undefined. */
export function cleanPresentationSeconds(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  return Math.min(PRESENTATION_SECONDS_MAX, Math.max(PRESENTATION_SECONDS_MIN, Math.round(raw)));
}

/** 저장된 설정에서 발표 목표 시간(초)을 꺼낸다. 없거나 깨졌으면 기본(180초). */
export function presentationSecondsOf(settings: unknown): number {
  if (!settings || typeof settings !== "object") return PRESENTATION_SECONDS_DEFAULT;
  return cleanPresentationSeconds((settings as AssignmentSettings).presentationSeconds) ?? PRESENTATION_SECONDS_DEFAULT;
}

/**
 * 낭독 과제 설정을 검사한다. 글 id 는 실제 낭독 글만(중복 제거, 1~2개), 인식 단계는 auto|1|2|3(없으면 auto).
 * 쓸 글이 없거나 글이 너무 많으면 null.
 */
export function cleanReadAloudSettings(raw: unknown): ReadAloudSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.passageIds)) return null;
  const ids = [...new Set(r.passageIds.filter((x): x is string => typeof x === "string"))];
  if (ids.length === 0 || ids.length > READ_ALOUD_MAX_PASSAGES || r.passageIds.length > READ_ALOUD_MAX_PASSAGES) return null;
  if (!ids.every((id) => getReadAloudPassage(id))) return null;
  const t = r.asrTier;
  if (t !== undefined && t !== 1 && t !== 2 && t !== 3 && t !== "auto") return null;
  const asrTier: ReadAloudAsrTier = t ?? "auto";
  return { passageIds: ids, asrTier };
}

/** 저장된 설정에서 낭독 설정을 꺼낸다. 없거나 깨졌으면 null. */
export function readAloudSettingsOf(settings: unknown): ReadAloudSettings | null {
  if (!settings || typeof settings !== "object") return null;
  return cleanReadAloudSettings((settings as AssignmentSettings).readAloud);
}
