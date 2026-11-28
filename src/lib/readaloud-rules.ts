// 낭독 시도 기록을 모아 보는 순수 계산(DB 없음). 숫자만 다룬다.

export interface AttemptView {
  studentId: number;
  passageId: string;
  attemptNo: number;
  mode: "machine" | "self";
  readSeconds: number;
  total: number;
  read: number;
  correct: number;
  flagged: number;
  cleared: number;
  inserted: number;
  wcpm: number;
  wcpmAfter: number;
}

export interface ModeSummary {
  attempts: number;
  /** 가장 좋은 분당 어절 수(컴퓨터가 센 값 / 학생이 확인한 뒤의 값) */
  bestWcpm: number;
  bestWcpmAfter: number;
  /** 첫 시도와 마지막 시도의 값(시도가 하나면 같다) */
  firstWcpm: number;
  lastWcpm: number;
  firstWcpmAfter: number;
  lastWcpmAfter: number;
  /** 표시된 어절 ÷ 읽은 어절(모든 시도 합) */
  flaggedRatio: number;
  /** 학생이 지운 표시 ÷ 표시된 어절. 표시가 없었으면 null */
  clearedRatio: number | null;
}

export interface PassageSummary {
  passageId: string;
  attempts: number;
  machine: ModeSummary | null;
  /** 대체 활동(녹음 없이 스스로 표시) */
  self: ModeSummary | null;
}

function summarizeMode(rows: readonly AttemptView[]): ModeSummary | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.attemptNo - b.attemptNo);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const read = sorted.reduce((s, r) => s + r.read, 0);
  const flagged = sorted.reduce((s, r) => s + r.flagged, 0);
  const cleared = sorted.reduce((s, r) => s + r.cleared, 0);
  return {
    attempts: sorted.length,
    bestWcpm: Math.max(...sorted.map((r) => r.wcpm)),
    bestWcpmAfter: Math.max(...sorted.map((r) => r.wcpmAfter)),
    firstWcpm: first.wcpm,
    lastWcpm: last.wcpm,
    firstWcpmAfter: first.wcpmAfter,
    lastWcpmAfter: last.wcpmAfter,
    flaggedRatio: read > 0 ? flagged / read : 0,
    clearedRatio: flagged > 0 ? cleared / flagged : null,
  };
}

/** 한 학생의 시도를 글별로 모은다(글 번호 순서는 주어진 순서). */
export function summarizePassages(rows: readonly AttemptView[], passageIds: readonly string[]): PassageSummary[] {
  return passageIds.map((passageId) => {
    const mine = rows.filter((r) => r.passageId === passageId);
    return {
      passageId,
      attempts: mine.length,
      machine: summarizeMode(mine.filter((r) => r.mode === "machine")),
      self: summarizeMode(mine.filter((r) => r.mode === "self")),
    };
  });
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
export const fmtWcpm = (x: number): string => String(round1(x));
export const fmtPercent = (x: number | null): string => (x === null ? "-" : `${Math.round(x * 100)}%`);

/** 연구용 CSV 한 줄(숫자만, 학생은 번호로만 적는다) */
export const READ_ALOUD_CSV_HEADER = [
  "student_number", "passage_id", "attempt_no", "mode", "read_seconds", "total", "read", "correct", "flagged", "cleared",
  "inserted", "wcpm", "wcpm_after", "engine", "model_id", "dtype", "device", "rtf",
];
