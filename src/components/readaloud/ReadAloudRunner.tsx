"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  WCPM_MAX,
  readAloudEojeols,
  applySelfCheck,
  buildAttemptPayload,
  buildSelfAttemptPayload,
  chooseReadAloudModel,
  resampleTo16k,
  scoreReading,
  trimSilence,
  type ReadAloudModelChoice,
  type ReadingScore,
} from "@/core/readaloud";
import { canUseTier3, type SpeechProbe, type Tier3Availability } from "@/core/speech";
import { PassageText, type TokenState } from "./PassageText";
import { loadBrowserAsr, readTier1Rtf, saveTier1Rtf, transcribeInBrowser } from "./asr-engine";
import { MIC_MESSAGES, MicError, checkMic, startRecorder, type Recorder } from "./recorder";
import { getNaraeSpeech } from "./speech-bridge";

export interface ReadAloudRunnerView {
  assignmentId: number;
  title: string;
  isOpen: boolean;
  canRecord: boolean;
  asrTier: "auto" | "1" | "2" | "3";
  passages: { id: string; title: string; text: string; eojeolCount: number; attempts: number; attemptsLeft: number }[];
}

const MAX_RECORD_SECONDS = 120;
const MIN_HEARD_SECONDS = 2;

type Phase = "pick" | "prep" | "ready" | "recording" | "recognizing" | "result" | "self-ready" | "self-running" | "self-mark";

interface ResultState {
  score: ReadingScore;
  engine: { engine: "app" | "browser"; modelId: string; dtype: "q8"; device: string; rtf: number };
  cleared: Set<number>;
  selected: number | null;
}

function browserProbe(): SpeechProbe {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
  return { cores: nav.hardwareConcurrency, memoryGB: nav.deviceMemory, webgpu: !!nav.gpu, tier1Rtf: readTier1Rtf() };
}

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function ReadAloudRunner({ view }: { view: ReadAloudRunnerView }) {
  const [passages, setPassages] = useState(view.passages);
  const [mode, setMode] = useState<"machine" | "self">(view.canRecord ? "machine" : "self");
  const [passageId, setPassageId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("pick");
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ mic?: string; model?: string } | null>(null);
  const [loadPct, setLoadPct] = useState<number | null>(null);
  const [engineReady, setEngineReady] = useState(false);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [choice, setChoice] = useState<ReadAloudModelChoice | null>(null);
  const [recogSec, setRecogSec] = useState(0);
  const [result, setResult] = useState<ResultState | null>(null);
  const [marked, setMarked] = useState<Set<number>>(new Set());
  const [selfSeconds, setSelfSeconds] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const recorderRef = useRef<Recorder | null>(null);
  const choiceRef = useRef<ReadAloudModelChoice | null>(null);
  const startedAt = useRef(0);
  const stopRef = useRef<() => void>(() => {});
  const pipeRef = useRef<Awaited<ReturnType<typeof loadBrowserAsr>> | null>(null);
  const mounted = useRef(true);

  const passage = useMemo(() => passages.find((p) => p.id === passageId) ?? null, [passages, passageId]);

  const stopMic = useCallback(() => {
    recorderRef.current?.cancel();
    recorderRef.current = null;
  }, []);

  // 화면을 떠나거나 탭이 가려지면 녹음을 멈추고 마이크를 끈다.
  useEffect(() => {
    mounted.current = true;
    const off = () => stopMic();
    window.addEventListener("pagehide", off);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", off);
      stopMic();
    };
  }, [stopMic]);

  // 시계(녹음 남은 시간, 스톱워치)
  useEffect(() => {
    if (phase !== "recording" && phase !== "self-running") return;
    const id = window.setInterval(() => {
      const sec = (performance.now() - startedAt.current) / 1000;
      setElapsed(sec);
      if (phase === "recording" && sec >= MAX_RECORD_SECONDS) stopRef.current();
    }, 200);
    return () => window.clearInterval(id);
  }, [phase]);

  // 인식 중 경과 초(느린 3단계에서 멈춘 게 아니라는 표시)
  useEffect(() => {
    if (phase !== "recognizing") return;
    const t0 = performance.now();
    setRecogSec(0);
    const id = window.setInterval(() => setRecogSec(Math.floor((performance.now() - t0) / 1000)), 500);
    return () => window.clearInterval(id);
  }, [phase]);

  const backToPick = () => {
    stopMic();
    setPassageId(null);
    setPhase("pick");
    setResult(null);
    setMarked(new Set());
    setNotice(null);
    setProblem(null);
    setSaveError(null);
    setSaved(false);
  };

  // ---------------------------------------------------------------- 준비(모델 불러오기 + 마이크 확인)
  const prepare = useCallback(async () => {
    setPhase("prep");
    setProblem(null);
    setNotice(null);
    setLoadPct(null);
    setEngineReady(false);
    const probs: { mic?: string; model?: string } = {};
    const micCheck = checkMic().catch((e) => {
      probs.mic = MIC_MESSAGES[e instanceof MicError ? e.problem : "other"];
    });
    const modelPrep = (async () => {
      try {
        if (!choiceRef.current) {
          const bridge = getNaraeSpeech();
          let app: { installed: { id: string; tier: number; dtypes: ("q8" | "fp16")[] }[] } | null = null;
          let tier3: Tier3Availability | undefined;
          if (bridge) {
            try {
              app = { installed: (await bridge.models()).map((m) => ({ id: m.id, tier: m.tier, dtypes: m.installed })) };
            } catch {
              app = null;
            }
            // 3단계는 교사가 정했을 때만 판단한다. 앱 정보에는 GPU 메모리가 없어서 GPU 는 쓰지 않고 CPU 경로로 판단한다.
            if (app && view.asrTier === "3") {
              try {
                const info = await bridge.info();
                tier3 = canUseTier3({ native: true, cores: info.logicalCores, memoryGB: info.ramGB });
              } catch {
                tier3 = { available: false, reason: "기기 정보를 알 수 없어요." };
              }
            }
          }
          choiceRef.current = chooseReadAloudModel({ asrTier: view.asrTier, app, probe: browserProbe(), tier3 });
          if (mounted.current) setChoice(choiceRef.current);
        }
        if (choiceRef.current.engine === "browser" && !pipeRef.current) {
          pipeRef.current = await loadBrowserAsr(choiceRef.current.modelId, (p) => mounted.current && setLoadPct(p));
        }
      } catch {
        probs.model = "이 기기에서 음성 인식 준비가 안 됐어요. 선생님께 알려 주세요.";
      }
    })();
    await Promise.all([micCheck, modelPrep]);
    if (!mounted.current) return;
    setEngineReady(!probs.model);
    setProblem(probs.mic || probs.model ? probs : null);
    setPhase("ready");
  }, [view.asrTier]);

  const choosePassage = (id: string) => {
    stopMic();
    setPassageId(id);
    setResult(null);
    setMarked(new Set());
    setSaveError(null);
    setSaved(false);
    setNotice(null);
    if (mode === "machine") void prepare();
    else setPhase("self-ready");
  };

  const switchToSelf = () => {
    stopMic();
    setMode("self");
    setProblem(null);
    setNotice(null);
    setPhase("self-ready");
  };

  // ---------------------------------------------------------------- 녹음
  const startReading = async () => {
    setNotice(null);
    try {
      const rec = await startRecorder((l) => mounted.current && setLevel(l));
      recorderRef.current = rec;
      startedAt.current = performance.now();
      setElapsed(0);
      setLevel(0);
      setPhase("recording");
    } catch (e) {
      setProblem({ mic: MIC_MESSAGES[e instanceof MicError ? e.problem : "other"] });
      setPhase("ready");
    }
  };

  const finishReading = async () => {
    const rec = recorderRef.current;
    if (!rec || !passage) return;
    recorderRef.current = null;
    setPhase("recognizing");
    // 소리는 이 함수 안의 지역 변수로만 두고, 끝나면 참조가 사라진다(저장·전송 없음).
    let audio: Float32Array | null = null;
    try {
      const rec0 = await rec.stop();
      const all = resampleTo16k(rec0.samples, rec0.sampleRate);
      const trim = trimSilence(all, 16000);
      if (trim.seconds < MIN_HEARD_SECONDS) {
        setNotice("소리가 잘 들리지 않았어요. 마이크에 조금 더 가까이 대고 또박또박 읽어 보아요.");
        setPhase("ready");
        return;
      }
      audio = all.slice(trim.startSample, trim.endSample);
      const choice = choiceRef.current;
      if (!choice) throw new Error("no-engine");
      let text = "";
      let rtf = 0;
      let device = "wasm";
      if (choice.engine === "app") {
        const bridge = getNaraeSpeech();
        if (!bridge) throw new Error("no-bridge");
        const r = await bridge.transcribe(audio, { modelId: choice.modelId, dtype: "q8", device: "auto" });
        text = r.text;
        rtf = r.rtf;
        device = String(r.device ?? "app").toLowerCase();
      } else {
        const pipe = pipeRef.current ?? (await loadBrowserAsr(choice.modelId));
        const r = await transcribeInBrowser(pipe, audio);
        text = r.text;
        rtf = r.rtf;
        if (choice.modelId === "narae-asr-lite") saveTier1Rtf(rtf, audio.length / 16000);
      }
      const score = scoreReading({ passageText: passage.text, hypothesis: text, seconds: trim.seconds });
      if (!mounted.current) return;
      setResult({ score, engine: { engine: choice.engine, modelId: choice.modelId, dtype: "q8", device, rtf }, cleared: new Set(), selected: null });
      setPhase("result");
    } catch {
      if (!mounted.current) return;
      setNotice("소리를 글로 바꾸다가 멈췄어요. 다시 읽어 보거나, 스스로 점검으로 바꿔 보아요.");
      setPhase("ready");
    } finally {
      audio = null;
    }
  };
  stopRef.current = () => void finishReading();

  // ---------------------------------------------------------------- 저장(숫자만)
  const save = async (body: Record<string, unknown>) => {
    if (!passage) return;
    if (typeof body.wcpm === "number" && body.wcpm > WCPM_MAX) {
      setSaveError("읽은 시간이 너무 짧아요. 처음부터 다시 읽어 볼까요?");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/readaloud/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assignmentId: view.assignmentId, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSaveError(data.error ?? "저장하지 못했어요. 다시 눌러 주세요.");
        return;
      }
      setPassages((list) => list.map((p) => (p.id === passage.id ? { ...p, attempts: p.attempts + 1, attemptsLeft: Math.max(0, p.attemptsLeft - 1) } : p)));
      setSaved(true);
    } catch {
      setSaveError("저장하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const saveMachine = () => {
    if (!passage || !result) return;
    const selfCheck = applySelfCheck(result.score, [...result.cleared]);
    void save(buildAttemptPayload({ passageId: passage.id, score: result.score, selfCheck, engine: result.engine }) as unknown as Record<string, unknown>);
  };
  const saveSelf = () => {
    if (!passage) return;
    void save(buildSelfAttemptPayload(passage.id, selfSeconds, [...marked]) as unknown as Record<string, unknown>);
  };

  const readAgain = () => {
    stopMic();
    setResult(null);
    setMarked(new Set());
    setSaved(false);
    setSaveError(null);
    setNotice(null);
    if (mode === "machine") void prepare();
    else setPhase("self-ready");
  };

  const toggleCleared = (idx: number) =>
    setResult((r) => {
      if (!r) return r;
      const cleared = new Set(r.cleared);
      if (cleared.has(idx)) cleared.delete(idx);
      else cleared.add(idx);
      return { ...r, cleared };
    });
  const tapResult = (idx: number) => setResult((r) => (r ? { ...r, selected: r.selected === idx ? null : idx } : r));
  const toggleMarked = (idx: number) =>
    setMarked((m) => {
      const next = new Set(m);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });

  const startSelf = () => {
    startedAt.current = performance.now();
    setElapsed(0);
    setPhase("self-running");
  };
  const stopSelf = () => {
    setSelfSeconds((performance.now() - startedAt.current) / 1000);
    setPhase("self-mark");
  };

  // ---------------------------------------------------------------- 화면
  const header = (
    <header className="space-y-2">
      <Link href="/student" className="text-sm text-stone-500 underline">← 목록으로</Link>
      <h1 className="text-xl font-bold">{view.title}</h1>
      <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-700" data-testid="privacy-note">
        {mode === "machine" ? "녹음은 이 기기 안에서만 쓰고 바로 지워요." : "이번에는 녹음 없이 스스로 점검해요."}
      </p>
    </header>
  );

  if (phase === "pick" || !passage) {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        <h2 className="text-lg font-semibold">읽을 글을 골라요</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {passages.map((p) => {
            const done = p.attemptsLeft <= 0;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={done}
                  onClick={() => choosePassage(p.id)}
                  className="card flex min-h-24 w-full flex-col items-start gap-1 text-left transition hover:border-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
                  data-testid={`passage-${p.id}`}
                >
                  <span className="text-lg font-bold">{p.title}</span>
                  <span className="text-sm text-stone-600">{p.eojeolCount}어절</span>
                  <span className={`text-sm font-semibold ${done ? "text-stone-500" : "text-brand-700"}`}>
                    {done ? "연습을 다 했어요" : `남은 횟수 ${p.attemptsLeft}번`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!view.isOpen && <p className="rounded-xl bg-stone-100 px-3 py-2 text-sm text-stone-600">과제가 닫혀서 읽어 볼 수는 있지만 저장할 수 없어요.</p>}
      </main>
    );
  }

  const backButton = (
    <button type="button" onClick={backToPick} className="btn-ghost min-h-11 text-sm">← 다른 글 고르기</button>
  );
  const titleBar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">{passage.title}</h2>
      {phase !== "recording" && phase !== "recognizing" && phase !== "self-running" ? backButton : null}
    </div>
  );
  const altButton = (
    <button type="button" onClick={switchToSelf} className="btn-ghost min-h-11">녹음 없이 스스로 점검하기</button>
  );

  const tierNote = choice ? (
    <p className="text-xs text-stone-400" data-testid="asr-tier-note">음성 인식: {choice.tier}단계({choice.engine === "app" ? "앱" : "브라우저"})</p>
  ) : null;

  // 준비 중
  if (phase === "prep") {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <div className="card space-y-3 text-center" role="status">
          <Spinner />
          <p className="font-semibold">음성 인식을 준비하고 있어요.</p>
          {loadPct !== null && (
            <div>
              <div className="h-3 overflow-hidden rounded-full bg-stone-200" aria-hidden><div className="h-full bg-brand-500 transition-all" style={{ width: `${loadPct}%` }} /></div>
              <p className="mt-1 text-sm text-stone-600">{loadPct}% 불러왔어요</p>
            </div>
          )}
          <p className="text-sm text-stone-500">처음에는 조금 걸려요. 마이크도 확인하고 있어요.</p>
        </div>
      </main>
    );
  }

  // 읽기 전(녹음)
  if (phase === "ready") {
    const blocked = !!problem?.mic || !engineReady;
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        {notice && <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900" role="alert" data-testid="notice">{notice}</p>}
        {problem?.model && (
          <div className="card space-y-3" role="alert" data-testid="problem-model">
            <p className="font-semibold">{problem.model}</p>
            {altButton}
          </div>
        )}
        {problem?.mic && (
          <div className="card space-y-3" role="alert" data-testid="problem-mic">
            <p className="font-semibold">{problem.mic}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void prepare()} className="btn-ghost min-h-11">다시 확인하기</button>
              {altButton}
            </div>
          </div>
        )}
        <div className="card"><PassageText text={passage.text} /></div>
        <button type="button" onClick={() => void startReading()} disabled={blocked} className="btn-primary min-h-14 w-full text-lg" data-testid="start-reading">
          읽기 시작
        </button>
        {tierNote}
      </main>
    );
  }

  if (phase === "recording") {
    const left = Math.max(0, Math.ceil(MAX_RECORD_SECONDS - elapsed));
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <div className="card space-y-3" role="status">
          <p className="font-semibold text-red-700"><span aria-hidden>● </span>듣고 있어요. 또박또박 읽어요.</p>
          <div className="h-4 overflow-hidden rounded-full bg-stone-200" role="img" aria-label="소리 크기"><div className="h-full bg-brand-500 transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} data-testid="level-bar" /></div>
          <p className="text-sm text-stone-600">남은 시간 {fmtClock(left)} (최대 2분)</p>
        </div>
        <div className="card"><PassageText text={passage.text} /></div>
        <button type="button" onClick={() => void finishReading()} className="btn-primary min-h-14 w-full text-lg" data-testid="finish-reading">다 읽었어요</button>
      </main>
    );
  }

  if (phase === "recognizing") {
    const slow = choice?.slow === true;
    const est = choice?.estSecPerMinute ? `${choice.estSecPerMinute}초` : "30초쯤";
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <div className="card space-y-3 text-center" role="status" data-testid="recognizing">
          <Spinner />
          {slow ? (
            <>
              <p className="font-semibold" data-testid="slow-note">가장 정확한 방법으로 듣고 있어요. 1분 낭독이면 {est} 걸려요.</p>
              <p className="text-sm text-stone-600" data-testid="recog-elapsed">멈춘 게 아니에요. 듣기 시작한 지 {recogSec}초 지났어요.</p>
            </>
          ) : (
            <p className="font-semibold">컴퓨터가 잘 듣고 있어요. 조금만 기다려요.</p>
          )}
        </div>
      </main>
    );
  }

  // 결과(녹음)
  if (phase === "result" && result) {
    const { score } = result;
    const check = applySelfCheck(score, [...result.cleared]);
    const stateOf = (i: number): TokenState => {
      if (i >= score.read) return "unread";
      if (!score.flagged.includes(i)) return "plain";
      return result.cleared.has(i) ? "cleared" : "flag";
    };
    const sel = result.selected;
    const heard = sel !== null ? score.heard?.[sel] : undefined;
    const word = sel !== null ? readAloudEojeols(passage.text)[sel] : "";
    const isCleared = sel !== null && result.cleared.has(sel);
    const bubble =
      sel !== null ? (
        <div className="relative my-2 ml-2 max-w-md rounded-2xl border border-amber-300 bg-amber-50 p-3 text-base leading-normal shadow-sm" role="group" aria-label="컴퓨터가 들은 말" data-testid="bubble">
          <p className="font-semibold">
            {heard ? <>컴퓨터에게는 &lsquo;{heard}&rsquo;{withRo(heard)} 들렸어요.</> : <>컴퓨터가 이 말을 듣지 못했어요.</>}
          </p>
          <p className="mt-1 text-sm text-stone-600">읽어야 할 말: {word}</p>
          <button type="button" aria-pressed={isCleared} onClick={() => toggleCleared(sel)} className={`mt-2 min-h-11 rounded-xl px-4 py-2 font-semibold ${isCleared ? "bg-emerald-600 text-white" : "border border-black/10 bg-white text-stone-800 hover:bg-stone-50"}`}>
            {isCleared ? "✓ 맞게 읽었어요 (다시 누르면 되돌려요)" : "맞게 읽었어요"}
          </button>
        </div>
      ) : null;
    const left = passage.attemptsLeft;
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <section className="card space-y-1 text-center" aria-live="polite" data-testid="score-card">
          <p className="text-sm text-stone-600">1분에 바르게 읽은 어절 수</p>
          <p className="text-5xl font-extrabold text-brand-700" data-testid="wcpm">{Math.round(check.cleared > 0 ? check.wcpmAfter : score.wcpm)}</p>
          {check.cleared > 0 && (
            <p className="text-sm text-stone-700" data-testid="self-score">컴퓨터가 센 점수 {Math.round(score.wcpm)} → 내가 확인한 점수 {Math.round(check.wcpmAfter)}</p>
          )}
          <p className="text-sm text-stone-600">읽은 시간 {Math.round(score.seconds)}초 · 연습에 참고만 해요.</p>
        </section>
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">
          {score.flagged.length - result.cleared.size > 0 ? `다시 읽어 볼 곳이 ${score.flagged.length - result.cleared.size}군데 있어요. ` : "다시 읽어 볼 곳이 없어요. "}
          컴퓨터가 잘못 들었을 수도 있어요. 내가 맞게 읽었다면 &lsquo;맞게 읽었어요&rsquo;를 눌러요.
        </p>
        <div className="card">
          <PassageText
            text={passage.text}
            stateOf={stateOf}
            tapStates={["flag", "cleared"]}
            onTap={tapResult}
            selected={sel}
            bubble={bubble}
            readEnd={score.unreadTail > 0 && score.read > 0 ? score.read - 1 : null}
          />
          {score.read === 0 && <p className="mt-3 text-stone-700">읽은 말이 들리지 않았어요. 다시 읽어 보아요.</p>}
        </div>
        <div className="space-y-3">
          {saved ? (
            <p className="card text-center font-semibold text-brand-700" role="status" data-testid="saved">
              저장했어요! {left > 0 ? `이 글은 ${left}번 더 연습할 수 있어요.` : "이 글은 연습을 다 했어요."}
            </p>
          ) : view.isOpen ? (
            <button type="button" onClick={saveMachine} disabled={saving} className="btn-primary min-h-14 w-full text-lg" data-testid="save">{saving ? "저장하는 중…" : "결과 저장하기"}</button>
          ) : (
            <p className="rounded-xl bg-stone-100 px-3 py-2 text-center text-stone-700">과제가 닫혀서 저장할 수 없어요.</p>
          )}
          {saveError && <p className="rounded-xl bg-red-50 px-3 py-2 text-red-800" role="alert" data-testid="save-error">{saveError}</p>}
          <div className="flex flex-wrap gap-2">
            {left > 0 || !saved ? (
              <button type="button" onClick={readAgain} className="btn-ghost min-h-12 flex-1" data-testid="read-again" disabled={left <= 0}>다시 읽기</button>
            ) : null}
            {backButton}
          </div>
        </div>
      </main>
    );
  }

  // 대체 활동(스스로 점검)
  const selfLeft = passage.attemptsLeft;
  if (phase === "self-ready") {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <div className="card"><PassageText text={passage.text} /></div>
        <p className="text-stone-600">소리 내어 읽고, 다 읽으면 &lsquo;다 읽었어요&rsquo;를 눌러요. 시간을 재 줄게요.</p>
        <button type="button" onClick={startSelf} className="btn-primary min-h-14 w-full text-lg" data-testid="self-start">읽기 시작</button>
      </main>
    );
  }
  if (phase === "self-running") {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        {header}
        {titleBar}
        <div className="card text-center" role="timer" aria-label="걸린 시간">
          <p className="text-4xl font-extrabold tabular-nums" data-testid="stopwatch">{fmtClock(elapsed)}</p>
        </div>
        <div className="card"><PassageText text={passage.text} /></div>
        <button type="button" onClick={stopSelf} className="btn-primary min-h-14 w-full text-lg" data-testid="self-stop">다 읽었어요</button>
      </main>
    );
  }
  // self-mark
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      {header}
      {titleBar}
      <section className="card space-y-1 text-center">
        <p className="text-sm text-stone-600">걸린 시간</p>
        <p className="text-3xl font-extrabold" data-testid="self-seconds">{Math.round(selfSeconds)}초</p>
      </section>
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">읽기 어려웠던 말을 눌러서 표시해요. 잘못 눌렀으면 다시 눌러요.</p>
      <div className="card">
        <PassageText text={passage.text} stateOf={(i) => (marked.has(i) ? "marked" : "plain")} tapStates={["plain", "marked"]} onTap={saved ? undefined : toggleMarked} />
      </div>
      <p className="text-sm text-stone-600" data-testid="marked-count">표시한 말 {marked.size}개</p>
      <div className="space-y-3">
        {saved ? (
          <p className="card text-center font-semibold text-brand-700" role="status" data-testid="saved">
            저장했어요! {selfLeft > 0 ? `이 글은 ${selfLeft}번 더 연습할 수 있어요.` : "이 글은 연습을 다 했어요."}
          </p>
        ) : view.isOpen ? (
          <button type="button" onClick={saveSelf} disabled={saving} className="btn-primary min-h-14 w-full text-lg" data-testid="save">{saving ? "저장하는 중…" : "저장하기"}</button>
        ) : (
          <p className="rounded-xl bg-stone-100 px-3 py-2 text-center text-stone-700">과제가 닫혀서 저장할 수 없어요.</p>
        )}
        {saveError && <p className="rounded-xl bg-red-50 px-3 py-2 text-red-800" role="alert" data-testid="save-error">{saveError}</p>}
        <div className="flex flex-wrap gap-2">
          {selfLeft > 0 || !saved ? (
            <button type="button" onClick={readAgain} disabled={selfLeft <= 0} className="btn-ghost min-h-12 flex-1" data-testid="read-again">다시 읽기</button>
          ) : null}
          {backButton}
        </div>
      </div>
    </main>
  );
}

function Spinner() {
  return <div aria-hidden className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-stone-200 border-t-brand-600" />;
}

/** '○○'로 / '○○'으로 (받침이 있으면 으로, ㄹ 받침은 로) */
function withRo(word: string): string {
  const last = Array.from(word.trim()).pop() ?? "";
  const code = last.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return "(으)로";
  const jong = code % 28;
  return jong === 0 || jong === 8 ? "로" : "으로";
}
