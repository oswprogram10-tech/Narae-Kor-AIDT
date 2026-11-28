// 브라우저 안 음성 인식 엔진(transformers.js, WASM, q8). 모델 파일은 이 호스트의 /models/asr/<모델 id>/ 에서만 읽고
// 해외 저장소는 쓰지 않는다. 불러온 파이프라인은 한 화면에서 한 번만 만들어 다시 쓴다.
import { collapseRepeats, whisperCallOptions } from "@/core/speech";

export const ASR_MODEL_BASE = "/models/asr/";
const RTF_KEY = "tier1Rtf";

type AsrPipe = (audio: Float32Array, opts: Record<string, unknown>) => Promise<unknown>;
const cache = new Map<string, Promise<AsrPipe>>();

/** 모델 파일을 불러온다(이미 불러왔으면 그대로). 실패하면 다음에 다시 시도할 수 있게 비운다. onProgress: 0~100 */
export function loadBrowserAsr(modelId: string, onProgress?: (pct: number | null) => void): Promise<AsrPipe> {
  let p = cache.get(modelId);
  if (!p) {
    p = (async () => {
      const tf = await import("@huggingface/transformers");
      tf.env.localModelPath = ASR_MODEL_BASE;
      tf.env.allowLocalModels = true;
      tf.env.allowRemoteModels = false;
      // 아래 ONNX 설정은 src/core/local/runtime.ts 와 같다(wasm 파일은 /ort/, 작업 스레드, 격리 상태면 여러 코어).
      const onnxWasm = (tf.env.backends.onnx as { wasm?: { wasmPaths?: unknown; proxy?: boolean; numThreads?: number } } | undefined)?.wasm;
      if (onnxWasm) {
        onnxWasm.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.asyncify.mjs", wasm: "/ort/ort-wasm-simd-threaded.asyncify.wasm" };
        onnxWasm.proxy = true;
        const g = globalThis as { crossOriginIsolated?: boolean; navigator?: { hardwareConcurrency?: number } };
        if (g.crossOriginIsolated) onnxWasm.numThreads = Math.max(1, Math.min(4, (g.navigator?.hardwareConcurrency ?? 2) - 1));
      }
      const files = new Map<string, { loaded: number; total: number }>();
      const progress_callback = (e: unknown) => {
        const ev = e as { status?: string; file?: string; loaded?: number; total?: number };
        if (ev.status === "progress" && ev.file && typeof ev.loaded === "number" && typeof ev.total === "number") {
          files.set(ev.file, { loaded: ev.loaded, total: ev.total });
          let l = 0;
          let t = 0;
          for (const f of files.values()) {
            l += f.loaded;
            t += f.total;
          }
          if (t > 0) onProgress?.(Math.min(100, Math.round((l / t) * 100)));
        }
      };
      const make = tf.pipeline as unknown as (task: string, model: string, opts: Record<string, unknown>) => Promise<unknown>;
      return (await make("automatic-speech-recognition", modelId, { device: "wasm", dtype: "q8", progress_callback })) as AsrPipe;
    })();
    p.catch(() => cache.delete(modelId));
    cache.set(modelId, p);
  }
  return p;
}

/** 16kHz 소리를 글로 바꾼다. 반복 루프로 생긴 되풀이는 줄인다. rtf = 처리 시간 ÷ 소리 길이 */
export async function transcribeInBrowser(pipe: AsrPipe, audio16k: Float32Array): Promise<{ text: string; rtf: number }> {
  const audioSeconds = audio16k.length / 16000;
  const t0 = performance.now();
  const out = (await pipe(audio16k, whisperCallOptions(audioSeconds))) as { text?: string } | { text?: string }[];
  const elapsed = (performance.now() - t0) / 1000;
  const raw = (Array.isArray(out) ? out[0]?.text : out?.text) ?? "";
  return { text: collapseRepeats(String(raw)).text, rtf: audioSeconds > 0 ? elapsed / audioSeconds : 0 };
}

/** 이 기기에서 1단계를 30초 이상 소리로 잰 RTF(숫자만 저장). 없거나 읽을 수 없으면 undefined */
export function readTier1Rtf(): number | undefined {
  try {
    const v = Number(window.localStorage.getItem(RTF_KEY));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

export function saveTier1Rtf(rtf: number, audioSeconds: number): void {
  if (!(audioSeconds >= 30) || !Number.isFinite(rtf) || rtf <= 0) return;
  try {
    window.localStorage.setItem(RTF_KEY, String(Math.round(rtf * 1000) / 1000));
  } catch {
    // 저장할 수 없는 환경이면 그냥 넘어간다.
  }
}
