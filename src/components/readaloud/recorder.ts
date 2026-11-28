// 마이크 녹음. 소리 조각은 메모리(Float32Array)에만 모으고 어디에도 저장하지 않는다. 멈추면 마이크 트랙을 바로 끈다.

export type MicProblem = "denied" | "nodevice" | "unsupported" | "other";
export class MicError extends Error {
  constructor(readonly problem: MicProblem) {
    super(problem);
  }
}

export const MIC_MESSAGES: Record<MicProblem, string> = {
  denied: "마이크를 쓸 수 있게 허락해 주세요. 주소 옆 자물쇠 그림에서 바꿀 수 있어요.",
  nodevice: "마이크를 찾지 못했어요. 마이크가 꽂혀 있는지 확인해 주세요.",
  unsupported: "이 기기에서는 마이크를 쓸 수 없어요.",
  other: "마이크를 켜지 못했어요. 잠시 뒤에 다시 해 보아요.",
};

async function openMic(): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) throw new MicError("unsupported");
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") throw new MicError("denied");
    if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") throw new MicError("nodevice");
    throw new MicError("other");
  }
}

/** 마이크를 쓸 수 있는지만 확인한다(바로 끈다). */
export async function checkMic(): Promise<void> {
  const stream = await openMic();
  stream.getTracks().forEach((t) => t.stop());
}

export interface Recording {
  /** 마이크가 준 그대로의 샘플(모노) */
  samples: Float32Array;
  sampleRate: number;
}

export interface Recorder {
  /** 녹음을 끝내고 소리를 돌려준다. 마이크는 바로 꺼진다. */
  stop(): Promise<Recording>;
  /** 소리를 버리고 마이크를 끈다. */
  cancel(): void;
}

const WORKLET_SRC = `
class NaraeRec extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(2048); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === 2048) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('narae-rec', NaraeRec);
`;

/** 녹음을 시작한다. onLevel 은 소리 크기(0~1)를 자주 알려 준다. */
export async function startRecorder(onLevel: (level: number) => void): Promise<Recorder> {
  const stream = await openMic();
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new MicError("unsupported");
  }
  let ctx: AudioContext | null = null;
  const chunks: Float32Array[] = [];
  let total = 0;
  let closed = false;
  const push = (data: Float32Array) => {
    if (closed) return;
    chunks.push(data);
    total += data.length;
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    onLevel(Math.min(1, Math.sqrt(sum / Math.max(1, data.length)) * 4));
  };
  let teardown = () => {};
  try {
    ctx = new Ctx();
    const sampleRate = ctx.sampleRate;
    const source = ctx.createMediaStreamSource(stream);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    mute.connect(ctx.destination);
    let usedWorklet = false;
    if (ctx.audioWorklet) {
      try {
        const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "application/javascript" }));
        try {
          await ctx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        const node = new AudioWorkletNode(ctx, "narae-rec", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
        node.port.onmessage = (e: MessageEvent) => push(e.data as Float32Array);
        source.connect(node);
        node.connect(mute);
        teardown = () => {
          node.port.onmessage = null;
          node.disconnect();
        };
        usedWorklet = true;
      } catch {
        usedWorklet = false;
      }
    }
    if (!usedWorklet) {
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => push(new Float32Array(e.inputBuffer.getChannelData(0)));
      source.connect(proc);
      proc.connect(mute);
      teardown = () => {
        proc.onaudioprocess = null;
        proc.disconnect();
      };
    }
    if (ctx.state === "suspended") await ctx.resume();
    const release = () => {
      if (closed) return;
      closed = true;
      stream.getTracks().forEach((t) => t.stop());
      try {
        teardown();
        source.disconnect();
      } catch {
        // 이미 끊겼으면 넘어간다.
      }
      void ctx?.close().catch(() => {});
    };
    return {
      async stop() {
        const wasClosed = closed;
        release();
        const samples = new Float32Array(wasClosed ? 0 : total);
        let at = 0;
        for (const c of chunks) {
          samples.set(c, at);
          at += c.length;
        }
        chunks.length = 0;
        return { samples, sampleRate };
      },
      cancel() {
        release();
        chunks.length = 0;
      },
    };
  } catch (e) {
    closed = true;
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close().catch(() => {});
    throw e instanceof MicError ? e : new MicError("other");
  }
}
