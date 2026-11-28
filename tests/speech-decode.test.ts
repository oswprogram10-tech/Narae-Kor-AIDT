import { describe, expect, it } from "vitest";

import { DEFAULT_MAX_TOKENS_PER_SEC, collapseRepeats, whisperCallOptions } from "@/core/speech";

describe("whisperCallOptions", () => {
  it("짧은 소리는 초당 상한 + 여유", () => {
    const o = whisperCallOptions(5);
    expect(o.max_new_tokens).toBe(Math.ceil(5 * DEFAULT_MAX_TOKENS_PER_SEC) + 24);
    expect(o).toMatchObject({ language: "korean", task: "transcribe", chunk_length_s: 30, stride_length_s: 5 });
  });
  it("30초를 넘어도 한 조각 기준이고 440을 넘지 않아요", () => {
    expect(whisperCallOptions(120).max_new_tokens).toBe(Math.min(440, 30 * DEFAULT_MAX_TOKENS_PER_SEC + 24));
    expect(whisperCallOptions(30).max_new_tokens).toBe(whisperCallOptions(300).max_new_tokens);
    expect(whisperCallOptions(30, { maxTokensPerSec: 100 }).max_new_tokens).toBe(440);
  });
  it("0·NaN 은 30초로 봐요", () => {
    const full = whisperCallOptions(30).max_new_tokens;
    expect(whisperCallOptions(0).max_new_tokens).toBe(full);
    expect(whisperCallOptions(Number.NaN).max_new_tokens).toBe(full);
    expect(whisperCallOptions(-3).max_new_tokens).toBe(full);
  });
  it("기본에는 반복 억제 키가 없고, 옵션을 주면 들어가요", () => {
    const d = whisperCallOptions(10);
    expect("no_repeat_ngram_size" in d).toBe(false);
    expect("repetition_penalty" in d).toBe(false);
    const z = whisperCallOptions(10, { noRepeatNgram: 0, repetitionPenalty: 1 });
    expect("no_repeat_ngram_size" in z).toBe(false);
    expect("repetition_penalty" in z).toBe(false);
    const o = whisperCallOptions(10, { noRepeatNgram: 4, repetitionPenalty: 1.2, maxTokensPerSec: 8 });
    expect(o.no_repeat_ngram_size).toBe(4);
    expect(o.repetition_penalty).toBe(1.2);
    expect(o.max_new_tokens).toBe(80 + 24);
  });
});

describe("collapseRepeats", () => {
  it("2~8어절 덩어리가 3번 이상 반복되면 1번으로", () => {
    expect(collapseRepeats("나는 학교에 갔어요 그리고 집에 가서 그리고 집에 가서 그리고 집에 가서 잤어요")).toEqual({
      text: "나는 학교에 갔어요 그리고 집에 가서 잤어요",
      collapsed: true,
    });
    expect(collapseRepeats("가 나 가 나 가 나 가 나").text).toBe("가 나");
  });
  it("한 어절은 4번 이상일 때만 1번으로", () => {
    expect(collapseRepeats("토끼가 토끼가 토끼가 토끼가 달려요")).toEqual({ text: "토끼가 달려요", collapsed: true });
    expect(collapseRepeats("토끼가 토끼가 토끼가 달려요")).toEqual({ text: "토끼가 토끼가 토끼가 달려요", collapsed: false });
  });
  it("한 어절 안에서 1~4글자 단위가 6번 이상이면 2번으로", () => {
    expect(collapseRepeats("그래서 하하하하하하하하 웃었어요").text).toBe("그래서 하하 웃었어요");
    expect(collapseRepeats("음 어머어머어머어머어머어머어머 놀라").text).toBe("음 어머어머 놀라");
    expect(collapseRepeats("아이고아이고아이고아이고아이고아이고").collapsed).toBe(true);
  });
  it("바꾸지 않아야 할 것", () => {
    for (const s of ["토끼가 토끼가 달려요", "토끼가 토끼가 토끼가 달려요", "하하하 웃었어요", "하하하하하 웃었어요", "가 나 가 나 다", "오늘은 날씨가 맑아서 공원에 갔어요."]) {
      expect(collapseRepeats(s)).toEqual({ text: s, collapsed: false });
    }
  });
  it("빈 문자열과 공백만 있는 글", () => {
    expect(collapseRepeats("")).toEqual({ text: "", collapsed: false });
    expect(collapseRepeats("   ")).toEqual({ text: "", collapsed: false });
  });
  it("공백을 정리하지만 반복을 줄인 것은 아니에요", () => {
    expect(collapseRepeats("  안녕   하세요 ")).toEqual({ text: "안녕 하세요", collapsed: false });
  });
});
