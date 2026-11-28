// 낭독 채점(학생 화면용). 어절 맞춤은 src/core/fluency 를 쓰고, 여기서는 '끝까지 읽지 않은 경우'와 '학생이 확인한 점수'를 다룬다.
import { alignEojeol, splitEojeols } from "../fluency";

export interface ReadingScore {
  /** 글 전체 어절 수 */
  total: number;
  /** 읽은 범위의 어절 수(= total - unreadTail) */
  read: number;
  /** 읽은 범위에서 바르게 읽은 어절 수 */
  correct: number;
  /** 다시 읽어 볼 곳(대치·삭제)의 원문 어절 번호(읽은 범위 안, 0부터) */
  flagged: number[];
  /** 읽은 범위에 끼어든 말의 덩어리 수 */
  inserted: number;
  /** 1분에 바르게 읽은 어절 수 */
  wcpm: number;
  /** 바르게 읽은 어절 ÷ 읽은 어절(0~1) */
  accuracy: number;
  /** 끝까지 읽지 않아 '읽지 않음'으로 뺀 끝의 어절 수 */
  unreadTail: number;
  /** 잰 읽기 시간(초) */
  seconds: number;
  /** 원문 어절마다 컴퓨터가 들은 말(길이 total). 빠뜨린 어절은 undefined. 화면 설명용이고 저장하지 않는다. */
  heard?: (string | undefined)[];
}

/**
 * 원문과 인식 결과를 맞춰 점수를 낸다. 글 끝에서 연속으로 빠진(삭제) 어절은 멈춘 뒤라 '읽지 않음'으로 보고 오류로 세지 않는다.
 * 중간에 빠진 어절은 오류다. 인식 결과가 비면 읽은 범위가 0이다.
 */
export function scoreReading(input: { passageText: string; hypothesis: string; seconds: number }): ReadingScore {
  const { items, insertions } = alignEojeol(input.passageText, input.hypothesis);
  const total = items.length;
  let tail = 0;
  while (tail < total && items[total - 1 - tail].op === "del") tail++;
  const read = total - tail;
  const flagged: number[] = [];
  for (let i = 0; i < read; i++) if (items[i].op !== "match") flagged.push(i);
  const correct = read - flagged.length;
  const inserted = insertions.filter((x) => x.at <= read).length;
  const seconds = Number.isFinite(input.seconds) && input.seconds > 0 ? input.seconds : 0;
  return {
    total,
    read,
    correct,
    flagged,
    inserted,
    wcpm: seconds > 0 ? correct / (seconds / 60) : 0,
    accuracy: read > 0 ? correct / read : 0,
    unreadTail: tail,
    seconds,
    heard: items.map((it) => it.hyp),
  };
}

export interface SelfCheckResult {
  /** 학생이 '맞게 읽었어요'로 지운 표시를 바르게 읽은 것으로 바꾼 뒤의 어절 수 */
  correctAfter: number;
  wcpmAfter: number;
  /** 실제로 반영된 지운 표시 수 */
  cleared: number;
  /** 반영된 어절 번호(표시된 곳 가운데 중복 없이) */
  clearedIdx: number[];
}

/** 학생이 지운 표시를 반영한 '내가 확인한 점수'. 표시된 어절이 아닌 번호와 중복은 무시한다. */
export function applySelfCheck(score: ReadingScore, clearedIdx: readonly number[]): SelfCheckResult {
  const flagged = new Set(score.flagged);
  const applied = [...new Set(clearedIdx)].filter((i) => flagged.has(i)).sort((a, b) => a - b);
  const correctAfter = score.correct + applied.length;
  return {
    correctAfter,
    wcpmAfter: score.seconds > 0 ? correctAfter / (score.seconds / 60) : 0,
    cleared: applied.length,
    clearedIdx: applied,
  };
}

/** 글을 어절로 나눈다(채점과 같은 방식). 학생 화면에서 번호를 맞출 때 쓴다. */
export function readAloudEojeols(passageText: string): string[] {
  return splitEojeols(passageText);
}
