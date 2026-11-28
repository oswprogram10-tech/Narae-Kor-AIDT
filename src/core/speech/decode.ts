// 낭독 음성 인식(Whisper) 디코딩 보호 장치: 호출 옵션과 반복 후처리. 순수 함수만 둔다(모델·네트워크 의존 없음).
// 배경: 양자화한 모델이 가끔 같은 말을 되풀이해 덧붙이는 반복 루프에 빠져 글자 오류가 크게 늘 수 있어요.

/** Whisper 한 조각의 최대 길이(초). transformers.js 호출의 chunk_length_s 와 같다. */
export const WHISPER_CHUNK_SECONDS = 30;
/** 디코더가 만들 수 있는 토큰 수의 하드 상한(Whisper 는 448 위치 중 시작 토큰 몇 개를 쓴다). */
export const WHISPER_MAX_NEW_TOKENS = 440;
/**
 * 소리 1초당 허용하는 토큰 수(기본 16).
 * 근거: Whisper 토크나이저로 한국어 낭독 문장을 재 보니 음절당 평균 1.07토큰(문장별 0.9~1.45, 2026-11-28).
 * 아이 낭독은 초당 약 2~5음절, 빨리 읽는 어른도 약 7음절 → 초당 최대 10토큰 안팎.
 * 정상 낭독의 끝이 잘리면 오경보가 되므로 넉넉히 잡고(16), 반복 루프(조각당 최대 440토큰)만 일찍 끊는다.
 */
export const DEFAULT_MAX_TOKENS_PER_SEC = 16;
/** 상한에 더하는 여유 토큰(문장 끝 기호·언어 토큰 등). */
const TOKEN_MARGIN = 24;

export interface WhisperDecodeOptions {
  /** 0보다 크면 no_repeat_ngram_size 로 전달(기본: 끔) */
  noRepeatNgram?: number;
  /** 1보다 크면 repetition_penalty 로 전달(기본: 끔) */
  repetitionPenalty?: number;
  /** 초당 토큰 상한(기본 DEFAULT_MAX_TOKENS_PER_SEC) */
  maxTokensPerSec?: number;
}

/**
 * transformers.js ASR 파이프라인(Whisper) 호출 옵션. 언어 ko·transcribe 고정, 30초씩 나눠(겹침 5초) 처리하고 조각당 생성 길이를 제한한다.
 * no_repeat_ngram_size·repetition_penalty 는 아이가 실제로 되풀이해 읽은 말을 지울 수 있어 기본은 끄고, 측정한 뒤에만 켠다.
 */
export function whisperCallOptions(audioSeconds: number, opts: WhisperDecodeOptions = {}): Record<string, unknown> {
  const secs = Number.isFinite(audioSeconds) && audioSeconds > 0 ? audioSeconds : WHISPER_CHUNK_SECONDS;
  const perSec = opts.maxTokensPerSec !== undefined && Number.isFinite(opts.maxTokensPerSec) && opts.maxTokensPerSec > 0 ? opts.maxTokensPerSec : DEFAULT_MAX_TOKENS_PER_SEC;
  const maxNew = Math.min(WHISPER_MAX_NEW_TOKENS, Math.ceil(Math.min(secs, WHISPER_CHUNK_SECONDS) * perSec) + TOKEN_MARGIN);
  const out: Record<string, unknown> = {
    language: "korean",
    task: "transcribe",
    chunk_length_s: WHISPER_CHUNK_SECONDS,
    stride_length_s: 5,
    max_new_tokens: maxNew,
  };
  if (opts.noRepeatNgram !== undefined && opts.noRepeatNgram > 0) out.no_repeat_ngram_size = Math.floor(opts.noRepeatNgram);
  if (opts.repetitionPenalty !== undefined && opts.repetitionPenalty > 1) out.repetition_penalty = opts.repetitionPenalty;
  return out;
}

const MAX_WORD_BLOCK = 8;

function collapseWordBlocks(words: string[]): string[] {
  let cur = words;
  for (let pass = 0; pass < 10; pass++) {
    const out: string[] = [];
    let changed = false;
    let i = 0;
    while (i < cur.length) {
      let done = false;
      for (let k = 1; k <= MAX_WORD_BLOCK && !done; k++) {
        const need = k === 1 ? 4 : 3; // 한 어절은 4번 이상일 때만(“토끼가 토끼가” 같은 2~3번은 실제 낭독일 수 있음)
        if (i + k * need > cur.length) continue;
        let reps = 1;
        while (i + (reps + 1) * k <= cur.length) {
          let same = true;
          for (let t = 0; t < k; t++) {
            if (cur[i + t] !== cur[i + reps * k + t]) {
              same = false;
              break;
            }
          }
          if (!same) break;
          reps++;
        }
        if (reps >= need) {
          for (let t = 0; t < k; t++) out.push(cur[i + t]);
          i += reps * k;
          changed = true;
          done = true;
        }
      }
      if (!done) out.push(cur[i++]);
    }
    cur = out;
    if (!changed) break;
  }
  return cur;
}

/**
 * 반복 루프로 생긴 되풀이만 보수적으로 줄인다(결정적).
 * a) 2~8어절 덩어리가 연속 3번 이상 → 1번, 한 어절은 연속 4번 이상 → 1번
 * b) 한 어절 안에서 1~4글자 단위가 연속 6번 이상 → 2번(“하하하” 같은 짧은 반복은 그대로)
 * c) 공백 정리. collapsed 는 반복을 줄였을 때만 true(공백만 정리한 것은 아님).
 */
export function collapseRepeats(text: string): { text: string; collapsed: boolean } {
  const words = text.split(/\s+/).filter(Boolean);
  let collapsed = false;
  const a = collapseWordBlocks(words);
  if (a.length !== words.length) collapsed = true;
  const b = a.map((w) => {
    const r = w.replace(/(.{1,4}?)\1{5,}/gu, "$1$1");
    if (r !== w) collapsed = true;
    return r;
  });
  return { text: b.join(" "), collapsed };
}
