import { getReadAloudPassage } from "@/core/readaloud";
import { deleteReadAloudAttempts } from "@/app/actions/teacher";
import { AutoRefresh } from "@/components/AutoRefresh";
import { fmtPercent, fmtWcpm, type ModeSummary } from "@/lib/readaloud-rules";
import type { ReadAloudStatus as Status } from "@/lib/readaloud";

const ASR_LABEL = { auto: "자동", 1: "1단계", 2: "2단계", 3: "3단계" } as const;

function change(first: number, last: number, attempts: number): string {
  if (attempts < 2) return "-";
  const d = last - first;
  return `${fmtWcpm(first)} → ${fmtWcpm(last)} (${d >= 0 ? "+" : ""}${fmtWcpm(d)})`;
}

function ModeCells({ m, kind }: { m: ModeSummary | null; kind: "machine" | "self" }) {
  if (!m) return <td colSpan={4} className="px-3 py-2 text-stone-400">{kind === "machine" ? "녹음 시도 없음" : "스스로 점검 없음"}</td>;
  return (
    <>
      <td className="px-3 py-2">
        {m.attempts}번 · <b>{fmtWcpm(m.bestWcpm)}</b>
        {kind === "machine" && <span className="text-stone-500"> / 확인 뒤 <b>{fmtWcpm(m.bestWcpmAfter)}</b></span>}
      </td>
      <td className="px-3 py-2">{change(kind === "machine" ? m.firstWcpmAfter : m.firstWcpm, kind === "machine" ? m.lastWcpmAfter : m.lastWcpm, m.attempts)}</td>
      <td className="px-3 py-2">{fmtPercent(m.flaggedRatio)}</td>
      <td className="px-3 py-2">{kind === "machine" ? fmtPercent(m.clearedRatio) : "-"}</td>
    </>
  );
}

export function ReadAloudTeacher({ assignmentId, status }: { assignmentId: number; status: Status }) {
  const { rows, passageIds } = status;
  const started = rows.filter((r) => r.attempts > 0).length;
  const consented = rows.filter((r) => r.consent).length;
  return (
    <div className="space-y-4" data-testid="read-aloud-status">
      <AutoRefresh />
      <p className="card text-sm text-stone-600">
        <b>연습 참고 지표이고 진단이 아니에요.</b> 컴퓨터가 잘못 들을 수도 있어서, 학생이 &lsquo;맞게 읽었어요&rsquo;로 지운 표시는 따로 세어요(기계와 학생 판단의 차이). 숫자는 1분에 바르게 읽은 어절 수예요.
        {!status.classEnabled && <span className="mt-1 block font-semibold text-amber-800">학급의 낭독 기능이 꺼져 있어요. 녹음 결과는 저장되지 않고, 학생은 스스로 점검만 할 수 있어요.</span>}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card text-center"><div className="text-sm text-stone-500">시작한 학생</div><div className="text-2xl font-bold">{started}/{rows.length}</div></div>
        <div className="card text-center"><div className="text-sm text-stone-500">녹음 동의</div><div className="text-2xl font-bold">{consented}/{rows.length}</div></div>
        <div className="card text-center"><div className="text-sm text-stone-500">음성 인식 단계</div><div className="text-2xl font-bold">{ASR_LABEL[status.asrTier]}</div></div>
        <div className="card text-center"><div className="text-sm text-stone-500">전체 시도</div><div className="text-2xl font-bold">{rows.reduce((s, r) => s + r.attempts, 0)}</div></div>
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-stone-50 text-left text-stone-500">
            <tr>
              <th className="px-3 py-2">번호</th>
              <th className="px-3 py-2">별명</th>
              <th className="px-3 py-2">글</th>
              <th className="px-3 py-2">구분</th>
              <th className="px-3 py-2">시도 · 가장 좋은 값</th>
              <th className="px-3 py-2">처음 → 마지막</th>
              <th className="px-3 py-2">표시 비율</th>
              <th className="px-3 py-2">지운 비율</th>
              <th className="px-3 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5">
            {rows.flatMap((r) =>
              passageIds.map((pid, i) => {
                const ps = r.passages.find((p) => p.passageId === pid);
                return [
                  <tr key={`${r.studentId}-${pid}-m`} className="align-top">
                    {i === 0 ? (
                      <>
                        <td rowSpan={passageIds.length * 2} className="px-3 py-2 font-bold">{r.number}</td>
                        <td rowSpan={passageIds.length * 2} className="px-3 py-2">
                          {r.nickname}
                          <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${r.consent ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{r.consent ? "동의" : "동의 안 함"}</span>
                        </td>
                      </>
                    ) : null}
                    <td rowSpan={2} className="px-3 py-2">{getReadAloudPassage(pid)?.title ?? pid}</td>
                    <td className="px-3 py-2 text-stone-500">녹음(기계)</td>
                    <ModeCells m={ps?.machine ?? null} kind="machine" />
                    <td rowSpan={2} className="px-3 py-2">
                      {ps && ps.attempts > 0 && (
                        <form action={deleteReadAloudAttempts.bind(null, assignmentId, r.studentId, pid)}>
                          <button className="text-xs text-stone-500 underline hover:text-stone-800" aria-label={`${r.number}번 학생의 ${getReadAloudPassage(pid)?.title ?? pid} 시도 지우기`}>시도 지우기</button>
                        </form>
                      )}
                    </td>
                  </tr>,
                  <tr key={`${r.studentId}-${pid}-s`} className="align-top">
                    <td className="px-3 py-2 text-stone-500">대체 활동(스스로)</td>
                    <ModeCells m={ps?.self ?? null} kind="self" />
                  </tr>,
                ];
              }),
            )}
            {rows.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-6 text-center text-stone-500">아직 입장한 학생이 없어요.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-stone-500">표시 비율은 읽은 어절 가운데 다시 읽어 볼 곳으로 표시된 비율이에요. 대체 활동은 학생이 직접 표시한 어절이에요.</p>
    </div>
  );
}
