import { describe, expect, it } from "vitest";
import { splitEojeols } from "@/core/fluency";
import {
  READ_ALOUD_PASSAGES,
  READ_ALOUD_STANDARD,
  READ_ALOUD_WORD_RANGE,
  applySelfCheck,
  getReadAloudPassage,
  readAloudBandOfGrade,
  readAloudPassagesForBand,
  resampleTo16k,
  scoreReading,
  trimSilence,
  validateAttempt,
} from "@/core/readaloud";
import { SPEECH_MODELS } from "@/core/speech";
import { getStandard } from "@/core/data/standards";
import { cleanReadAloudSettings, readAloudSettingsOf } from "@/lib/assignment-settings";

describe("낭독 글", () => {
  it("학년대마다 두 편, 어절 수가 범위 안이고 적어 둔 값과 같다", () => {
    for (const band of ["1-2", "3-4", "5-6"] as const) {
      const list = readAloudPassagesForBand(band);
      expect(list).toHaveLength(2);
      const { min, max } = READ_ALOUD_WORD_RANGE[band];
      for (const p of list) {
        const n = splitEojeols(p.text).length;
        expect(n).toBe(p.eojeolCount);
        expect(n).toBeGreaterThanOrEqual(min);
        expect(n).toBeLessThanOrEqual(max);
        expect(p.source).toBe("original");
      }
    }
    expect(new Set(READ_ALOUD_PASSAGES.map((p) => p.id)).size).toBe(READ_ALOUD_PASSAGES.length);
  });

  it("숫자·영문자·기호 표기가 없다(인식 표기 차이 방지)", () => {
    for (const p of READ_ALOUD_PASSAGES) {
      expect(p.text).not.toMatch(/[0-9A-Za-z]/);
      expect(p.text).not.toMatch(/[%&@#*+=<>/\\|~^_[\]{}()]/);
      expect(p.title).not.toMatch(/[0-9A-Za-z]/);
    }
  });

  it("학년대별 성취기준 코드는 87개 목록에 있고 학년대가 맞는다", () => {
    for (const band of ["1-2", "3-4", "5-6"] as const) {
      const s = getStandard(READ_ALOUD_STANDARD[band]);
      expect(s?.gradeBand).toBe(band);
      expect(s?.area).toBe("읽기");
    }
    expect(readAloudBandOfGrade(3)).toBe("3-4");
    expect(readAloudBandOfGrade(6)).toBe("5-6");
  });
});

/** 16kHz 소리 만들기: 무음 앞뒤 + 가운데 소리 */
function tone(sec: number, amp: number, rate = 16000): Float32Array {
  const out = new Float32Array(Math.round(sec * rate));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * 220 * i) / rate) * (0.6 + 0.4 * Math.sin((2 * Math.PI * 3 * i) / rate));
  return out;
}
function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe("trimSilence", () => {
  it("앞뒤의 조용한 구간을 빼고 읽은 시간을 잰다", () => {
    const noise = (sec: number) => tone(sec, 0.002).map((x, i) => x + (i % 7 === 0 ? 0.001 : 0));
    const sig = concat(noise(1), tone(2, 0.3), noise(1.5));
    const r = trimSilence(sig);
    expect(r.seconds).toBeGreaterThan(1.9);
    expect(r.seconds).toBeLessThan(2.1);
    expect(r.startSample).toBeGreaterThanOrEqual(15000);
    expect(r.endSample).toBeLessThanOrEqual(16000 * 3.1);
  });
  it("가운데에서 쉰 시간은 그대로 센다", () => {
    const sig = concat(tone(1, 0.3), new Float32Array(16000), tone(1, 0.3));
    expect(trimSilence(sig).seconds).toBeGreaterThan(2.9);
  });
  it("무음·너무 조용한 입력·빈 입력은 0초", () => {
    expect(trimSilence(new Float32Array(32000)).seconds).toBe(0);
    expect(trimSilence(tone(2, 0.0005)).seconds).toBe(0);
    expect(trimSilence(new Float32Array(0)).seconds).toBe(0);
  });
  it("다른 표본 속도에서도 초 단위로 잰다", () => {
    const sig = concat(new Float32Array(48000), tone(2, 0.3, 48000), new Float32Array(48000));
    const r = trimSilence(sig, 48000);
    expect(r.seconds).toBeGreaterThan(1.9);
    expect(r.seconds).toBeLessThan(2.1);
  });
});

describe("resampleTo16k", () => {
  it("16kHz는 복사본, 낮추면 길이가 줄고 높이면 늘어난다", () => {
    const same = tone(1, 0.3);
    const copy = resampleTo16k(same, 16000);
    expect(copy).not.toBe(same);
    expect(Array.from(copy.slice(0, 50))).toEqual(Array.from(same.slice(0, 50)));
    expect(resampleTo16k(tone(1, 0.3, 48000), 48000).length).toBe(16000);
    expect(resampleTo16k(tone(1, 0.3, 44100), 44100).length).toBe(16000);
    expect(resampleTo16k(tone(1, 0.3, 8000), 8000).length).toBe(16000);
    expect(resampleTo16k(new Float32Array(0), 48000).length).toBe(0);
  });
  it("소리 크기와 모양이 거의 그대로 남는다", () => {
    const hi = resampleTo16k(tone(1, 0.3, 48000), 48000);
    const lo = tone(1, 0.3, 16000);
    let diff = 0;
    for (let i = 100; i < 15900; i++) diff = Math.max(diff, Math.abs(hi[i] - lo[i]));
    expect(diff).toBeLessThan(0.05);
  });
});

describe("scoreReading", () => {
  const text = getReadAloudPassage("ra-12-rain")!.text;
  const words = splitEojeols(text);

  it("전부 맞게 읽음", () => {
    const s = scoreReading({ passageText: text, hypothesis: text, seconds: 30 });
    expect(s).toMatchObject({ total: words.length, read: words.length, correct: words.length, flagged: [], inserted: 0, unreadTail: 0, accuracy: 1 });
    expect(s.wcpm).toBeCloseTo(words.length * 2, 5);
  });

  it("끝까지 읽지 않고 멈추면 끝의 빠진 어절은 읽지 않음으로 뺀다", () => {
    const heard = words.slice(0, 30).join(" ");
    const s = scoreReading({ passageText: text, hypothesis: heard, seconds: 20 });
    expect(s.total).toBe(words.length);
    expect(s.unreadTail).toBe(words.length - 30);
    expect(s.read).toBe(30);
    expect(s.flagged).toEqual([]);
    expect(s.correct).toBe(30);
    expect(s.accuracy).toBe(1);
    expect(s.wcpm).toBeCloseTo(90, 5);
  });

  it("중간에 빠뜨린 어절과 바꿔 읽은 어절은 다시 읽어 볼 곳이다", () => {
    const heard = words.map((w, i) => (i === 3 ? "" : i === 10 ? "엉뚱한말" : w)).join(" ");
    const s = scoreReading({ passageText: text, hypothesis: heard, seconds: 40 });
    expect(s.flagged).toEqual([3, 10]);
    expect(s.read).toBe(words.length);
    expect(s.correct).toBe(words.length - 2);
    expect(s.unreadTail).toBe(0);
  });

  it("끼워 넣은 말은 덩어리로 세고 오류로 세지 않는다", () => {
    const heard = [...words.slice(0, 5), "음", "어", ...words.slice(5, 20), "아", ...words.slice(20)].join(" ");
    const s = scoreReading({ passageText: text, hypothesis: heard, seconds: 40 });
    expect(s.inserted).toBe(2);
    expect(s.flagged).toEqual([]);
    expect(s.correct).toBe(words.length);
  });

  it("빈 인식 결과는 읽은 범위가 0", () => {
    const s = scoreReading({ passageText: text, hypothesis: "", seconds: 30 });
    expect(s).toMatchObject({ read: 0, correct: 0, flagged: [], unreadTail: words.length, accuracy: 0, wcpm: 0 });
  });

  it("시간이 0이면 wcpm 0", () => {
    expect(scoreReading({ passageText: text, hypothesis: text, seconds: 0 }).wcpm).toBe(0);
  });
});

describe("applySelfCheck", () => {
  const text = getReadAloudPassage("ra-12-rain")!.text;
  const words = splitEojeols(text);
  const heard = words.map((w, i) => (i === 3 ? "엉뚱" : i === 10 ? "다른말" : i === 20 ? "저런" : w)).join(" ");
  const score = scoreReading({ passageText: text, hypothesis: heard, seconds: 30 });

  it("지운 표시만큼 바르게 읽은 어절이 늘고 wcpm 이 다시 계산된다", () => {
    expect(score.flagged).toEqual([3, 10, 20]);
    const r = applySelfCheck(score, [3, 20]);
    expect(r.cleared).toBe(2);
    expect(r.correctAfter).toBe(score.correct + 2);
    expect(r.wcpmAfter).toBeCloseTo((score.correct + 2) * 2, 5);
  });
  it("표시되지 않은 번호와 중복은 무시한다", () => {
    const r = applySelfCheck(score, [3, 3, 5, 999, -1]);
    expect(r.cleared).toBe(1);
    expect(r.clearedIdx).toEqual([3]);
    expect(applySelfCheck(score, []).correctAfter).toBe(score.correct);
  });
});

describe("validateAttempt", () => {
  const p = getReadAloudPassage("ra-12-rain")!;
  const machine = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    passageId: p.id, mode: "machine", readSeconds: 30, total: p.eojeolCount, read: p.eojeolCount, correct: p.eojeolCount - 4, flagged: 4, cleared: 1, inserted: 2,
    wcpm: (p.eojeolCount - 4) * 2, wcpmAfter: (p.eojeolCount - 3) * 2, engine: "browser", modelId: "narae-asr-lite", dtype: "q8", device: "wasm", rtf: 0.4, ...over,
  });
  const self = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    passageId: p.id, mode: "self", readSeconds: 40, total: p.eojeolCount, read: p.eojeolCount, correct: p.eojeolCount - 3, flagged: 3, cleared: 0, inserted: 0,
    wcpm: ((p.eojeolCount - 3) * 60) / 40, wcpmAfter: ((p.eojeolCount - 3) * 60) / 40, ...over,
  });

  it("올바른 기계·스스로 결과는 통과하고 알려진 칸만 남는다", () => {
    const m = validateAttempt(machine());
    expect(m.ok).toBe(true);
    const s = validateAttempt(self());
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.value).not.toHaveProperty("engine");
    expect(validateAttempt(machine({ device: undefined, rtf: undefined })).ok).toBe(true);
  });

  it("전사·글자 칸이나 모르는 키가 있으면 거절한다", () => {
    for (const key of ["transcript", "text", "hypothesis", "audio", "samples", "words"]) {
      const r = validateAttempt(machine({ [key]: "안녕" }));
      expect(r.ok).toBe(false);
      expect(validateAttempt(self({ [key]: "x" })).ok).toBe(false);
    }
  });

  it("모르는 글·모델·형식·방식은 거절한다", () => {
    expect(validateAttempt(machine({ passageId: "nope" })).ok).toBe(false);
    expect(validateAttempt(machine({ modelId: "gpt-5" })).ok).toBe(false);
    expect(validateAttempt(machine({ dtype: "fp32" })).ok).toBe(false);
    expect(validateAttempt(machine({ engine: "cloud" })).ok).toBe(false);
    expect(validateAttempt(machine({ mode: "other" })).ok).toBe(false);
    expect(validateAttempt(machine({ engine: undefined })).ok).toBe(false);
    for (const m of SPEECH_MODELS) {
      for (const d of m.dtypes) expect(validateAttempt(machine({ modelId: m.id, dtype: d })).ok).toBe(true);
    }
  });

  it("범위 밖·정수가 아닌·앞뒤가 맞지 않는 값은 거절한다", () => {
    const n = p.eojeolCount;
    for (const over of [
      { readSeconds: 0.5 }, { readSeconds: 181 }, { readSeconds: NaN }, { readSeconds: "30" },
      { total: n + 1 }, { read: n + 1 }, { read: -1 }, { read: 10.5 },
      { flagged: n }, { correct: n }, { cleared: 5 }, { cleared: -1 }, { inserted: -1 }, { inserted: 1.5 },
      { wcpm: 401 }, { wcpm: -1 }, { wcpm: 100 }, { wcpmAfter: 0 }, { rtf: -1 }, { rtf: 99 }, { device: "A B" }, { passageId: 3 },
    ]) {
      expect(validateAttempt(machine(over)).ok, JSON.stringify(over)).toBe(false);
    }
    for (const bad of [null, undefined, 3, "x", [], [1]]) expect(validateAttempt(bad).ok).toBe(false);
  });

  it("스스로 점검은 엔진 칸·지운 표시·끼워 넣기가 없고 끝까지 읽은 것으로 본다", () => {
    for (const over of [{ engine: "app" }, { modelId: "narae-asr-lite" }, { dtype: "q8" }, { device: "wasm" }, { rtf: 1 }, { cleared: 1 }, { inserted: 1 }, { read: 10, correct: 7 }]) {
      expect(validateAttempt(self(over)).ok, JSON.stringify(over)).toBe(false);
    }
  });

  it("끝까지 읽지 않은 기계 결과(읽은 범위가 글보다 짧음)도 통과한다", () => {
    const r = validateAttempt(machine({ read: 30, correct: 28, flagged: 2, cleared: 0, inserted: 0, wcpm: 56, wcpmAfter: 56 }));
    expect(r.ok).toBe(true);
  });
});

describe("낭독 과제 설정 검사", () => {
  it("글 1~2편, 인식 단계 auto|1|2|3", () => {
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"] })).toEqual({ passageIds: ["ra-12-moon"], asrTier: "auto" });
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon", "ra-34-bee", "ra-56-water"], asrTier: 2 })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon", "ra-12-moon"], asrTier: 1 })).toEqual({ passageIds: ["ra-12-moon"], asrTier: 1 });
    expect(cleanReadAloudSettings({ passageIds: ["nope"] })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: [] })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"], asrTier: 3 })).toEqual({ passageIds: ["ra-12-moon"], asrTier: 3 });
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"], asrTier: 4 })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"], asrTier: "3" })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"], asrTier: 0 })).toBeNull();
    expect(cleanReadAloudSettings({ passageIds: ["ra-12-moon"], asrTier: "1" })).toBeNull();
    for (const bad of [null, undefined, 3, "x", [], {}]) expect(cleanReadAloudSettings(bad)).toBeNull();
    expect(readAloudSettingsOf({ readAloud: { passageIds: ["ra-56-water"], asrTier: "auto" } })?.passageIds).toEqual(["ra-56-water"]);
    expect(readAloudSettingsOf(null)).toBeNull();
  });
});
