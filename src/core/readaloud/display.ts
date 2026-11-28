// 낭독 글을 화면에 보여 주기 위한 쪼개기. 번호는 채점의 어절 번호(splitEojeols 기준)와 같다.
import { splitEojeols } from "../fluency";

export interface DisplayToken {
  /** 문장부호가 붙은 채의 글자 */
  text: string;
  /** 채점의 어절 번호(0부터). 문장부호만 있는 덩어리는 어절이 아니라서 null */
  idx: number | null;
}

/** 문단(빈 줄로 나눔) → 덩어리 목록. 덩어리마다 채점 어절 번호를 붙인다. */
export function readAloudDisplay(text: string): DisplayToken[][] {
  let next = 0;
  return text
    .normalize("NFC")
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split(/\s+/)
        .filter(Boolean)
        .map((tok) => ({ text: tok, idx: splitEojeols(tok).length > 0 ? next++ : null })),
    )
    .filter((p) => p.length > 0);
}
