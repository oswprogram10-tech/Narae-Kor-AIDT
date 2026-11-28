// 낭독 인식 모델 고르기와 시도 결과(서버로 보내는 숫자) 만들기. 순수 함수만 둔다.
import { chooseSpeechTier, defaultModelForTier, getSpeechModel, type SpeechDtype, type SpeechProbe, type SpeechTier, type Tier3Availability } from "../speech";
import { getReadAloudPassage } from "./passages";
import { READ_SECONDS_MAX, READ_SECONDS_MIN, type ReadAloudAttemptInput } from "./result";
import type { ReadingScore, SelfCheckResult } from "./score";

export type ReadAloudAsrChoice = "auto" | "1" | "2" | "3";

export interface AppInstalledModel {
  id: string;
  tier: number;
  /** 앱에 설치된 형식 */
  dtypes: readonly SpeechDtype[];
}

export interface ReadAloudModelChoice {
  modelId: string;
  dtype: "q8";
  engine: "app" | "browser";
  /** 실제로 듣는 단계 */
  tier: 1 | 2 | 3;
  /** 해요체 설명(교사·연구용 기록과 화면 안내) */
  reason: string;
  /** 교사가 3단계로 정했는데 쓸 수 없어서 낮은 단계로 내려갔는지 */
  fellBack?: boolean;
  /** 3단계를 GPU 없이 돌려서 오래 걸린다는 안내가 필요한지 */
  slow?: boolean;
  /** slow 일 때 1분 낭독 처리 시간 어림(초). 모르면 없음 */
  estSecPerMinute?: number;
}

const PRO_ID = "narae-asr-pro";

/**
 * 낭독 인식에 쓸 모델을 고른다. 연구용(optional) 모델은 고르지 않고, 3단계(pro)는 교사가 asrTier "3" 으로 정했을 때만 쓴다(auto·1·2 는 3단계를 고르지 않는다).
 * - app 이 있으면(낭독 도우미 앱): 설치된 q8 모델 중 정한 단계. 정한 단계가 없으면 설치된 다른 1·2단계. 하나도 없으면 브라우저.
 * - 3단계: 앱이고 pro q8 이 설치돼 있고 tier3(canUseTier3 결과).available 일 때만. 아니면 설치된 1·2단계 중 높은 것(앱) 또는 브라우저 규칙으로 내려간다.
 * - 브라우저: 1→lite, 2→standard, auto(·3 이 내려온 경우)→기기에 맞춰(chooseSpeechTier). 브라우저에서는 3단계를 고르지 않는다.
 */
export function chooseReadAloudModel(input: {
  asrTier: ReadAloudAsrChoice;
  app?: { installed: readonly AppInstalledModel[] } | null;
  probe?: SpeechProbe;
  /** 3단계를 쓸 수 있는지(canUseTier3 결과). asrTier "3" 일 때만 본다. */
  tier3?: Tier3Availability;
}): ReadAloudModelChoice {
  const wants3 = input.asrTier === "3";
  let fallNote = "";
  if (input.app) {
    const q8Models = input.app.installed
      .filter((m) => m.dtypes.includes("q8"))
      .flatMap((m) => {
        const info = getSpeechModel(m.id);
        return info && !info.optional && info.dtypes.includes("q8") ? [info] : [];
      });
    if (wants3) {
      const pro = q8Models.find((m) => m.id === PRO_ID && m.tier === 3);
      if (pro && input.tier3?.available) {
        return {
          modelId: pro.id,
          dtype: "q8",
          engine: "app",
          tier: 3,
          reason: `선생님이 정한 가장 정확한 3단계를 앱에서 써요. ${input.tier3.reason}`,
          ...(input.tier3.slow ? { slow: true } : {}),
          ...(input.tier3.slow && input.tier3.estSecPerMinute !== undefined ? { estSecPerMinute: input.tier3.estSecPerMinute } : {}),
        };
      }
      fallNote = !pro ? "3단계 모델이 이 앱에 설치되어 있지 않아서" : "이 기기에서는 3단계를 쓸 수 없어";
      if (pro && input.tier3?.reason) fallNote += `(${input.tier3.reason})`;
    }
    const usable = q8Models.filter((m) => m.tier === 1 || m.tier === 2);
    if (usable.length > 0) {
      const byTier = (t: SpeechTier) => usable.find((m) => m.tier === t);
      const high = byTier(2) ?? byTier(1);
      const highTier = high!.tier as 1 | 2;
      const base = { modelId: high!.id, dtype: "q8" as const, engine: "app" as const, tier: highTier };
      if (wants3) return { ...base, fellBack: true, reason: `${fallNote} 설치된 ${highTier}단계로 들어요.` };
      if (input.asrTier === "auto") {
        return { ...base, reason: `앱에 설치된 모델 가운데 가장 정확한 ${highTier}단계를 써요.` };
      }
      const want = Number(input.asrTier) as 1 | 2;
      const exact = byTier(want);
      if (exact) return { ...base, modelId: exact.id, tier: want, reason: `선생님이 정한 ${want}단계를 앱에서 써요.` };
      return { ...base, reason: `선생님이 정한 ${want}단계가 이 앱에 설치되어 있지 않아서 설치된 ${highTier}단계를 써요.` };
    }
  }
  const prefix = input.app ? "앱에 쓸 수 있는 모델이 없어서 브라우저에서 돌려요. " : "";
  let tier: 1 | 2;
  let why: string;
  if (input.asrTier === "1") {
    tier = 1;
    why = "선생님이 정한 1단계를 브라우저에서 써요.";
  } else if (input.asrTier === "2") {
    tier = 2;
    why = "선생님이 정한 2단계를 브라우저에서 써요.";
  } else {
    const c = chooseSpeechTier(input.probe ?? {});
    tier = c.tier;
    why = c.reason;
    if (wants3) why = `${input.app ? fallNote || "이 기기에서는 3단계를 쓸 수 없어" : "3단계는 낭독 도우미 앱에서만 쓸 수 있어서"} 브라우저의 ${tier}단계로 들어요.`;
  }
  const model = defaultModelForTier(tier);
  return {
    modelId: model?.id ?? "narae-asr-lite",
    dtype: "q8",
    engine: "browser",
    tier,
    reason: prefix + why,
    ...(wants3 ? { fellBack: true } : {}),
  };
}

export interface EngineRecord {
  engine: "app" | "browser";
  modelId: string;
  dtype: "q8" | "fp16";
  device?: string;
  rtf?: number;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const clampSeconds = (s: number) => Math.min(READ_SECONDS_MAX, Math.max(READ_SECONDS_MIN, round1(s)));

/** 기계 채점 결과 + 학생 확인 + 엔진 정보 → 저장할 숫자들. wcpm 은 보내는 읽은 시간(소수 첫째 자리)으로 계산해 소수 첫째 자리로 반올림한다. */
export function buildAttemptPayload(input: {
  passageId: string;
  score: ReadingScore;
  selfCheck: SelfCheckResult;
  engine: EngineRecord;
}): ReadAloudAttemptInput {
  const { score, selfCheck, engine } = input;
  const readSeconds = clampSeconds(score.seconds);
  const perMin = readSeconds / 60;
  const out: ReadAloudAttemptInput = {
    passageId: input.passageId,
    mode: "machine",
    readSeconds,
    total: score.total,
    read: score.read,
    correct: score.correct,
    flagged: score.flagged.length,
    cleared: selfCheck.cleared,
    inserted: score.inserted,
    wcpm: round1(score.correct / perMin),
    wcpmAfter: round1(selfCheck.correctAfter / perMin),
    engine: engine.engine,
    modelId: engine.modelId,
    dtype: engine.dtype,
  };
  if (engine.device && /^[a-z0-9._-]{1,24}$/.test(engine.device)) out.device = engine.device;
  if (engine.rtf !== undefined && Number.isFinite(engine.rtf) && engine.rtf >= 0 && engine.rtf <= 50) out.rtf = Math.round(engine.rtf * 1000) / 1000;
  return out;
}

/** 대체 활동(스스로 점검) 결과. 끝까지 읽은 것으로 보고, 표시한 어절 수만큼을 어려웠던 곳으로 센다. */
export function buildSelfAttemptPayload(passageId: string, seconds: number, markedIdx: readonly number[]): ReadAloudAttemptInput {
  const passage = getReadAloudPassage(passageId);
  const total = passage?.eojeolCount ?? 0;
  const flagged = Math.min(total, new Set(markedIdx.filter((i) => Number.isInteger(i) && i >= 0 && i < total)).size);
  const readSeconds = clampSeconds(Number.isFinite(seconds) ? seconds : 0);
  const correct = total - flagged;
  const wcpm = round1(correct / (readSeconds / 60));
  return { passageId, mode: "self", readSeconds, total, read: total, correct, flagged, cleared: 0, inserted: 0, wcpm, wcpmAfter: wcpm };
}
