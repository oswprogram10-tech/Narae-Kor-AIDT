import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { validateAttempt } from "@/core/readaloud";
import { saveAttempt } from "@/lib/readaloud";

// 낭독 시도 결과(숫자만) 저장. 글자·전사·소리를 받지 않는다(알 수 없는 칸이 있으면 거절).
export async function POST(req: Request) {
  const session = await getSession();
  if (!session || session.kind !== "student") return NextResponse.json({ error: "로그인이 필요해요." }, { status: 401 });
  // 본문: { assignmentId, ...ReadAloudAttemptInput } (칸을 펼쳐 보낸다)
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "결과 형식이 맞지 않아요." }, { status: 400 });
  const { assignmentId, ...attempt } = body;
  if (typeof assignmentId !== "number" || !Number.isInteger(assignmentId) || assignmentId <= 0) {
    return NextResponse.json({ error: "과제를 확인해 주세요." }, { status: 400 });
  }
  const checked = validateAttempt(attempt);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
  const out = await saveAttempt(session.studentId, session.classId, assignmentId, checked.value);
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ attemptNo: out.attemptNo });
}
