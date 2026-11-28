// 낭독 시도 결과(서버로 보내는 숫자만)의 형태와 검사. 글자·전사·소리를 담는 칸은 없고, 알 수 없는 키가 있으면 거절한다.
import { SPEECH_MODELS } from "../speech";
import { getReadAloudPassage } from "./passages";

/** 글당 시도 최대 횟수 */
export const READ_ALOUD_MAX_ATTEMPTS = 5;
export const READ_SECONDS_MIN = 1;
export const READ_SECONDS_MAX = 180;
export const WCPM_MAX = 400;

export interface ReadAloudAttemptInput {
  passageId: string;
  /** machine = 녹음해서 컴퓨터가 채점, self = 대체 활동(녹음 없이 스톱워치와 스스로 표시) */
  mode: "machine" | "self";
  readSeconds: number;
  total: number;
  read: number;
  correct: number;
  /** machine: 컴퓨터가 표시한 수, self: 학생이 직접 표시한 수 */
  flagged: number;
  /** 학생이 '맞게 읽었어요'로 지운 수 */
  cleared: number;
  inserted: number;
  wcpm: number;
  wcpmAfter: number;
  engine?: "app" | "browser";
  modelId?: string;
  dtype?: "q8" | "fp16";
  device?: string;
  rtf?: number;
}

const KEYS = new Set([
  "passageId", "mode", "readSeconds", "total", "read", "correct", "flagged", "cleared", "inserted", "wcpm", "wcpmAfter",
  "engine", "modelId", "dtype", "device", "rtf",
]);
const ENGINE_KEYS = ["engine", "modelId", "dtype", "device", "rtf"] as const;
/** wcpm 이 어절 수와 읽은 시간으로 계산한 값과 이만큼(어절/분)까지 다른 건 반올림으로 본다 */
const WCPM_TOLERANCE = 1;

export type AttemptValidation = { ok: true; value: ReadAloudAttemptInput } | { ok: false; error: string };

const fail = (error: string): AttemptValidation => ({ ok: false, error });
const isInt = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
const isNum = (x: unknown, min: number, max: number): x is number => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max;

/** 서버가 받은 값을 검사한다. 통과하면 알려진 칸만 담은 새 객체를 준다. */
export function validateAttempt(input: unknown): AttemptValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail("결과 형식이 맞지 않아요.");
  const r = input as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!KEYS.has(k)) return fail("알 수 없는 칸이 있어요.");
  const passage = typeof r.passageId === "string" ? getReadAloudPassage(r.passageId) : undefined;
  if (!passage) return fail("읽을 글을 찾을 수 없어요.");
  if (r.mode !== "machine" && r.mode !== "self") return fail("읽기 방식을 확인해 주세요.");
  if (!isNum(r.readSeconds, READ_SECONDS_MIN, READ_SECONDS_MAX)) return fail("읽은 시간이 맞지 않아요.");
  if (r.total !== passage.eojeolCount) return fail("글의 어절 수가 맞지 않아요.");
  const total = passage.eojeolCount;
  if (!isInt(r.read, 0, total)) return fail("읽은 어절 수가 맞지 않아요.");
  if (!isInt(r.flagged, 0, r.read)) return fail("표시한 어절 수가 맞지 않아요.");
  if (!isInt(r.correct, 0, r.read) || r.correct !== r.read - r.flagged) return fail("바르게 읽은 어절 수가 맞지 않아요.");
  if (!isInt(r.cleared, 0, r.flagged)) return fail("지운 표시 수가 맞지 않아요.");
  if (!isInt(r.inserted, 0, total)) return fail("끼워 넣은 덩어리 수가 맞지 않아요.");
  if (!isNum(r.wcpm, 0, WCPM_MAX) || !isNum(r.wcpmAfter, 0, WCPM_MAX)) return fail("분당 어절 수가 맞지 않아요.");
  const perMin = r.readSeconds / 60;
  if (Math.abs(r.wcpm - r.correct / perMin) > WCPM_TOLERANCE) return fail("분당 어절 수가 맞지 않아요.");
  if (Math.abs(r.wcpmAfter - (r.correct + r.cleared) / perMin) > WCPM_TOLERANCE) return fail("확인한 분당 어절 수가 맞지 않아요.");

  const out: ReadAloudAttemptInput = {
    passageId: passage.id,
    mode: r.mode,
    readSeconds: r.readSeconds,
    total,
    read: r.read,
    correct: r.correct,
    flagged: r.flagged,
    cleared: r.cleared,
    inserted: r.inserted,
    wcpm: r.wcpm,
    wcpmAfter: r.wcpmAfter,
  };
  const given = ENGINE_KEYS.filter((k) => r[k] !== undefined && r[k] !== null);
  if (r.mode === "self") {
    // 대체 활동: 끝까지 읽고 스스로 표시한다. 엔진 칸·지운 표시·끼워 넣기는 없다.
    if (given.length > 0) return fail("스스로 점검에는 인식 엔진 칸이 없어요.");
    if (r.read !== total || r.cleared !== 0 || r.inserted !== 0) return fail("스스로 점검 결과가 맞지 않아요.");
    return { ok: true, value: out };
  }
  if (r.engine !== "app" && r.engine !== "browser") return fail("인식 엔진을 확인해 주세요.");
  const model = typeof r.modelId === "string" ? SPEECH_MODELS.find((m) => m.id === r.modelId) : undefined;
  if (!model) return fail("음성 인식 모델을 확인해 주세요.");
  if (r.dtype !== "q8" && r.dtype !== "fp16") return fail("모델 형식을 확인해 주세요.");
  if (!model.dtypes.includes(r.dtype)) return fail("모델 형식을 확인해 주세요.");
  out.engine = r.engine;
  out.modelId = model.id;
  out.dtype = r.dtype;
  if (r.device !== undefined && r.device !== null) {
    if (typeof r.device !== "string" || !/^[a-z0-9._-]{1,24}$/.test(r.device)) return fail("장치 이름을 확인해 주세요.");
    out.device = r.device;
  }
  if (r.rtf !== undefined && r.rtf !== null) {
    if (!isNum(r.rtf, 0, 50)) return fail("처리 속도 값이 맞지 않아요.");
    out.rtf = r.rtf;
  }
  return { ok: true, value: out };
}
