"use client";

import { Fragment, type ReactNode } from "react";
import { readAloudDisplay } from "@/core/readaloud";

/** plain=보통, flag=다시 읽어 볼 곳, cleared=내가 맞게 읽었다고 확인함, unread=끝까지 읽지 않아 남은 곳, marked=내가 어려웠다고 표시함 */
export type TokenState = "plain" | "flag" | "cleared" | "unread" | "marked";

const STYLE: Record<TokenState, string> = {
  plain: "",
  flag: "bg-amber-100 underline decoration-amber-500 decoration-[3px] underline-offset-[6px]",
  cleared: "bg-emerald-50 underline decoration-emerald-600 decoration-dotted decoration-2 underline-offset-[6px]",
  unread: "text-stone-400",
  marked: "bg-amber-100 underline decoration-amber-500 decoration-[3px] underline-offset-[6px]",
};
const ICON: Partial<Record<TokenState, string>> = { flag: "✎", cleared: "✓", marked: "✎" };
const LABEL: Partial<Record<TokenState, string>> = { flag: "다시 읽어 볼 곳", cleared: "내가 맞게 읽었다고 확인한 곳", marked: "어려웠다고 표시한 곳", unread: "읽지 않은 곳" };

/** 낭독 글: 큰 글씨, 문단, 어절마다 번호(채점과 같은 번호). 표시는 색만이 아니라 밑줄과 그림 글자로도 해요. */
export function PassageText({
  text,
  stateOf,
  onTap,
  tapStates = [],
  selected,
  bubble,
  readEnd,
}: {
  text: string;
  stateOf?: (idx: number) => TokenState;
  /** 누를 수 있는 어절(tapStates 에 든 상태)을 눌렀을 때 */
  onTap?: (idx: number) => void;
  tapStates?: TokenState[];
  selected?: number | null;
  /** 선택한 어절이 든 문단 끝에 보여 줄 말풍선 */
  bubble?: ReactNode;
  /** 마지막으로 읽은 어절 번호 뒤에 '여기까지 읽었어요'를 보인다 */
  readEnd?: number | null;
}) {
  const paras = readAloudDisplay(text);
  return (
    <div className="space-y-4 text-xl leading-[2.6] sm:text-2xl sm:leading-[2.6]" data-testid="passage-text">
      {paras.map((para, pi) => (
        <div key={pi}>
          <p>
            {para.map((tok, ti) => {
              const st: TokenState = tok.idx !== null && stateOf ? stateOf(tok.idx) : "plain";
              const tappable = tok.idx !== null && !!onTap && tapStates.includes(st);
              const cls = `${STYLE[st]} rounded px-1 py-1`;
              const inner = (
                <>
                  {tok.text}
                  {ICON[st] ? <span aria-hidden className="ml-0.5 align-super text-xs">{ICON[st]}</span> : null}
                  {LABEL[st] ? <span className="sr-only"> ({LABEL[st]})</span> : null}
                </>
              );
              return (
                <Fragment key={ti}>
                  {tappable && tok.idx !== null ? (
                    <button
                      type="button"
                      data-idx={tok.idx}
                      aria-pressed={st === "marked" ? true : st === "plain" ? false : undefined}
                      aria-expanded={selected === tok.idx ? true : undefined}
                      onClick={() => onTap?.(tok.idx as number)}
                      className={`${cls} inline min-h-11 cursor-pointer text-left align-baseline hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${selected === tok.idx ? "ring-2 ring-brand-500" : ""}`}
                    >
                      {inner}
                    </button>
                  ) : (
                    <span data-idx={tok.idx ?? undefined} className={cls}>{inner}</span>
                  )}
                  {readEnd !== null && readEnd !== undefined && tok.idx === readEnd ? (
                    <span className="mx-1 inline-block rounded-full bg-stone-200 px-2 py-0.5 text-sm font-semibold text-stone-700" data-testid="read-end">
                      ▏여기까지 읽었어요
                    </span>
                  ) : null}{" "}
                </Fragment>
              );
            })}
          </p>
          {bubble && selected !== null && selected !== undefined && para.some((t) => t.idx === selected) ? bubble : null}
        </div>
      ))}
    </div>
  );
}
