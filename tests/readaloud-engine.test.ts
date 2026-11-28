import { describe, expect, it } from "vitest";
import { splitEojeols } from "@/core/fluency";
import { canUseTier3 } from "@/core/speech";
import {
  READ_ALOUD_PASSAGES,
  applySelfCheck,
  buildAttemptPayload,
  buildSelfAttemptPayload,
  chooseReadAloudModel,
  readAloudDisplay,
  scoreReading,
  validateAttempt,
} from "@/core/readaloud";

const q8 = ["q8"] as const;
const both = ["q8", "fp16"] as const;

describe("낭독 인식 모델 고르기", () => {
  const lite = { id: "narae-asr-lite", tier: 1, dtypes: both };
  const std = { id: "narae-asr-standard", tier: 2, dtypes: q8 };
  const pro = { id: "narae-asr-pro", tier: 3, dtypes: q8 };
  const moon = { id: "narae-asr-moonshine-ko", tier: 1, dtypes: q8 };

  it("앱 auto: 설치된 1·2단계 중 높은 것", () => {
    const c = chooseReadAloudModel({ asrTier: "auto", app: { installed: [lite, std] } });
    expect(c).toMatchObject({ modelId: "narae-asr-standard", dtype: "q8", engine: "app" });
  });
  it("앱: 3단계와 연구용 모델은 고르지 않는다", () => {
    expect(chooseReadAloudModel({ asrTier: "auto", app: { installed: [pro, moon, lite] } }).modelId).toBe("narae-asr-lite");
    expect(chooseReadAloudModel({ asrTier: "auto", app: { installed: [pro, moon] } }).engine).toBe("browser");
  });
  it("앱: 정한 단계가 있으면 그것, 없으면 다른 설치 모델과 까닭", () => {
    expect(chooseReadAloudModel({ asrTier: "1", app: { installed: [lite, std] } }).modelId).toBe("narae-asr-lite");
    const c = chooseReadAloudModel({ asrTier: "2", app: { installed: [lite] } });
    expect(c.modelId).toBe("narae-asr-lite");
    expect(c.engine).toBe("app");
    expect(c.reason).toContain("설치되어 있지 않아서");
  });
  it("앱: q8 이 없고 fp16 만 설치된 모델은 쓰지 않는다", () => {
    expect(chooseReadAloudModel({ asrTier: "auto", app: { installed: [{ id: "narae-asr-lite", tier: 1, dtypes: ["fp16"] }] } }).engine).toBe("browser");
  });
  it("앱에 설치된 모델이 없으면 브라우저", () => {
    const c = chooseReadAloudModel({ asrTier: "1", app: { installed: [] } });
    expect(c).toMatchObject({ engine: "browser", modelId: "narae-asr-lite" });
    expect(c.reason).toContain("브라우저");
  });
  it("브라우저: 1→lite, 2→standard, auto 는 기기 실측에 따라", () => {
    expect(chooseReadAloudModel({ asrTier: "1" }).modelId).toBe("narae-asr-lite");
    expect(chooseReadAloudModel({ asrTier: "2" }).modelId).toBe("narae-asr-standard");
    expect(chooseReadAloudModel({ asrTier: "auto" })).toMatchObject({ engine: "browser", modelId: "narae-asr-lite", dtype: "q8" });
    expect(chooseReadAloudModel({ asrTier: "auto", probe: { tier1Rtf: 0.05, memoryGB: 8 } }).modelId).toBe("narae-asr-standard");
    expect(chooseReadAloudModel({ asrTier: "auto", probe: { tier1Rtf: 0.3 } }).modelId).toBe("narae-asr-lite");
    expect(chooseReadAloudModel({ asrTier: "auto", probe: { tier1Rtf: 0.05, memoryGB: 2 } }).modelId).toBe("narae-asr-lite");
  });
});

describe("낭독 인식 3단계 고르기(교사가 정했을 때만)", () => {
  const lite = { id: "narae-asr-lite", tier: 1, dtypes: ["q8"] as const };
  const std = { id: "narae-asr-standard", tier: 2, dtypes: ["q8"] as const };
  const pro = { id: "narae-asr-pro", tier: 3, dtypes: ["q8"] as const };
  const strong = canUseTier3({ native: true, cores: 12, memoryGB: 20 });
  const weak = canUseTier3({ native: true, cores: 4, memoryGB: 4 });

  it("앱 + pro 설치 + 가능하면 pro, CPU 경로라 느림 안내", () => {
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [lite, std, pro] }, tier3: strong });
    expect(c).toMatchObject({ modelId: "narae-asr-pro", dtype: "q8", engine: "app", tier: 3, slow: true });
    expect(c.fellBack).toBeUndefined();
  });
  it("속도를 알면 1분 처리 시간 어림을 싣는다", () => {
    const t3 = canUseTier3({ native: true, cores: 12, memoryGB: 20, tier1Rtf: 0.08 });
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [std, pro] }, tier3: t3 });
    expect(c.modelId).toBe("narae-asr-pro");
    expect(c.estSecPerMinute).toBe(t3.estSecPerMinute);
    expect(c.estSecPerMinute).toBeGreaterThan(0);
  });
  it("GPU 모드면 느림 표시가 없다", () => {
    const t3 = canUseTier3({ gpu: true, vramGB: 8 });
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [pro] }, tier3: t3 });
    expect(c).toMatchObject({ modelId: "narae-asr-pro", tier: 3 });
    expect(c.slow).toBeUndefined();
  });
  it("앱 + pro 미설치 → 설치된 2단계로 내려가고 까닭을 적는다", () => {
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [lite, std] }, tier3: strong });
    expect(c).toMatchObject({ modelId: "narae-asr-standard", engine: "app", tier: 2, fellBack: true });
    expect(c.slow).toBeUndefined();
    expect(c.reason).toContain("3단계");
    expect(c.reason).toContain("2단계");
  });
  it("앱 + 조건 부족 → 2단계(2단계가 없으면 1단계)", () => {
    expect(weak.available).toBe(false);
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [lite, std, pro] }, tier3: weak });
    expect(c).toMatchObject({ modelId: "narae-asr-standard", tier: 2, fellBack: true });
    expect(c.reason).toContain("이 기기에서는 3단계를 쓸 수 없어");
    expect(chooseReadAloudModel({ asrTier: "3", app: { installed: [lite, pro] }, tier3: weak })).toMatchObject({ modelId: "narae-asr-lite", tier: 1 });
  });
  it("tier3 정보가 없으면 pro 를 고르지 않는다", () => {
    expect(chooseReadAloudModel({ asrTier: "3", app: { installed: [std, pro] } }).modelId).toBe("narae-asr-standard");
  });
  it("앱인데 조건이 안 되고 pro 만 있으면 브라우저 규칙으로 내려간다", () => {
    const c = chooseReadAloudModel({ asrTier: "3", app: { installed: [pro] }, tier3: weak });
    expect(c).toMatchObject({ engine: "browser", fellBack: true });
    expect(c.tier).not.toBe(3);
  });
  it("브라우저에서는 3단계를 절대 고르지 않는다", () => {
    for (const tier3 of [strong, weak, undefined]) {
      const c = chooseReadAloudModel({ asrTier: "3", tier3, probe: { tier1Rtf: 0.05, memoryGB: 8 } });
      expect(c).toMatchObject({ engine: "browser", modelId: "narae-asr-standard", tier: 2, fellBack: true });
      expect(c.reason).toContain("앱");
      expect(chooseReadAloudModel({ asrTier: "3", tier3 }).modelId).toBe("narae-asr-lite");
    }
  });
  it("auto·1·2 는 pro 가 설치돼 있고 가능해도 3단계를 고르지 않는다", () => {
    for (const asrTier of ["auto", "1", "2"] as const) {
      const c = chooseReadAloudModel({ asrTier, app: { installed: [lite, std, pro] }, tier3: strong });
      expect(c.modelId).not.toBe("narae-asr-pro");
      expect(c.tier).toBeLessThan(3);
      expect(c.slow).toBeUndefined();
      expect(c.fellBack).toBeUndefined();
    }
  });
  it("pro 로 인식한 결과의 저장 숫자도 검사를 통과한다", () => {
    const passage = READ_ALOUD_PASSAGES[2];
    const score = scoreReading({ passageText: passage.text, hypothesis: passage.text, seconds: 40 });
    const payload = buildAttemptPayload({
      passageId: passage.id,
      score,
      selfCheck: applySelfCheck(score, []),
      engine: { engine: "app", modelId: "narae-asr-pro", dtype: "q8", device: "cpu", rtf: 0.4 },
    });
    expect(payload.modelId).toBe("narae-asr-pro");
    expect(validateAttempt(payload)).toMatchObject({ ok: true });
  });
});

describe("낭독 글 보여 주기 번호", () => {
  it("모든 글에서 보이는 덩어리의 번호가 채점 어절 번호와 같다", () => {
    for (const p of READ_ALOUD_PASSAGES) {
      const eoj = splitEojeols(p.text);
      const toks = readAloudDisplay(p.text).flat();
      const numbered = toks.filter((t) => t.idx !== null);
      expect(numbered).toHaveLength(eoj.length);
      numbered.forEach((t, i) => {
        expect(t.idx).toBe(i);
        expect(splitEojeols(t.text).join("")).toBe(eoj[i]);
      });
    }
  });
  it("문장부호만 있는 덩어리는 번호가 없다", () => {
    const d = readAloudDisplay("안녕 ! 하세요\n\n둘째 문단").map((p) => p.map((t) => t.idx));
    expect(d).toEqual([[0, null, 1], [2, 3]]);
  });
});

describe("낭독 결과 숫자 만들기", () => {
  const passage = READ_ALOUD_PASSAGES[2];
  const words = passage.text.split(/\s+/);
  const engine = { engine: "browser" as const, modelId: "narae-asr-lite", dtype: "q8" as const, device: "wasm", rtf: 0.0871234 };

  it("기계 결과가 validateAttempt 를 통과하고 heard 가 어절 수만큼 있다", () => {
    const hyp = words.filter((_, i) => i !== 5).map((w, i) => (i === 10 ? "엉뚱" : w)).join(" ");
    for (const seconds of [31.04, 40.049, 40.05, 59.99, 12.345, 179.96]) {
      const score = scoreReading({ passageText: passage.text, hypothesis: hyp, seconds });
      expect(score.heard).toHaveLength(score.total);
      const self = applySelfCheck(score, score.flagged.slice(0, 1));
      const payload = buildAttemptPayload({ passageId: passage.id, score, selfCheck: self, engine });
      expect(validateAttempt(payload)).toMatchObject({ ok: true });
      expect(payload.wcpm * 10).toBeCloseTo(Math.round(payload.wcpm * 10), 6);
      expect(payload.rtf).toBe(0.087);
      expect(payload.cleared).toBe(1);
      expect(payload).not.toHaveProperty("transcript");
    }
  });
  it("끝까지 읽지 않은 경우와 아무것도 안 맞은 경우도 통과한다", () => {
    for (const hyp of [words.slice(0, 20).join(" "), "가나다"]) {
      const score = scoreReading({ passageText: passage.text, hypothesis: hyp, seconds: 15.5 });
      const payload = buildAttemptPayload({ passageId: passage.id, score, selfCheck: applySelfCheck(score, []), engine: { ...engine, device: undefined, rtf: undefined } });
      expect(validateAttempt(payload)).toMatchObject({ ok: true });
    }
  });
  it("스스로 점검 결과가 통과한다(엔진 칸 없음)", () => {
    for (const seconds of [25, 33.33, 90.04, 500]) {
      const p = buildSelfAttemptPayload(passage.id, seconds, [1, 1, 2, 7, 9999, -1]);
      expect(p).toMatchObject({ mode: "self", total: passage.eojeolCount, read: passage.eojeolCount, flagged: 3, correct: passage.eojeolCount - 3, cleared: 0, inserted: 0 });
      expect(p.wcpmAfter).toBe(p.wcpm);
      expect(p.engine).toBeUndefined();
      expect(validateAttempt(p)).toMatchObject({ ok: true });
    }
    expect(validateAttempt(buildSelfAttemptPayload(passage.id, 45, []))).toMatchObject({ ok: true });
  });
});
