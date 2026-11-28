// 낭독 녹음 소리를 다루는 순수 함수. 소리는 메모리에서만 쓰고 저장하지 않는다.

export interface TrimOptions {
  /** 한 창의 길이(밀리초, 기본 30) */
  windowMs?: number;
  /** 문턱값 = 큰 소리 기준(상위 10% 창의 RMS) × 이 비율(기본 0.12) */
  relative?: number;
  /** 큰 소리 기준이 이 값보다 작으면 사실상 무음으로 본다(기본 0.005) */
  minLoudRms?: number;
}

export interface TrimResult {
  /** 소리가 있는 구간의 시작·끝(끝은 포함하지 않는 위치) */
  startSample: number;
  endSample: number;
  /** 조용한 앞뒤를 뺀 길이(초). 너무 조용하면 0 */
  seconds: number;
}

/** 앞뒤의 조용한 구간을 뺀 읽은 시간을 잰다. 가운데에서 쉰 시간은 그대로 센다. */
export function trimSilence(samples: Float32Array, sampleRate = 16000, opts: TrimOptions = {}): TrimResult {
  const none: TrimResult = { startSample: 0, endSample: 0, seconds: 0 };
  if (!(sampleRate > 0) || samples.length === 0) return none;
  const win = Math.max(1, Math.round((sampleRate * (opts.windowMs ?? 30)) / 1000));
  const count = Math.ceil(samples.length / win);
  const rms: number[] = [];
  for (let w = 0; w < count; w++) {
    const from = w * win;
    const to = Math.min(samples.length, from + win);
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    rms.push(Math.sqrt(sum / (to - from)));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const loud = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  if (!(loud >= (opts.minLoudRms ?? 0.005))) return none;
  const threshold = loud * (opts.relative ?? 0.12);
  let first = -1;
  let last = -1;
  for (let w = 0; w < count; w++) {
    if (rms[w] >= threshold) {
      if (first < 0) first = w;
      last = w;
    }
  }
  if (first < 0) return none;
  const startSample = first * win;
  const endSample = Math.min(samples.length, (last + 1) * win);
  return { startSample, endSample, seconds: (endSample - startSample) / sampleRate };
}

/** 16kHz로 바꾼다. 낮추는 쪽은 구간 평균, 높이는 쪽은 선형 보간. 같으면 복사본을 준다. */
export function resampleTo16k(samples: Float32Array, fromRate: number): Float32Array {
  const to = 16000;
  if (!(fromRate > 0) || samples.length === 0) return new Float32Array(0);
  if (fromRate === to) return new Float32Array(samples);
  const ratio = fromRate / to;
  const outLen = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLen);
  if (ratio > 1) {
    for (let i = 0; i < outLen; i++) {
      const a = i * ratio;
      const b = Math.min(samples.length, a + ratio);
      let sum = 0;
      let weight = 0;
      for (let j = Math.floor(a); j < b; j++) {
        const w = Math.min(j + 1, b) - Math.max(j, a);
        if (w <= 0) continue;
        sum += samples[j] * w;
        weight += w;
      }
      out[i] = weight > 0 ? sum / weight : 0;
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const frac = pos - j;
      const next = samples[Math.min(j + 1, samples.length - 1)];
      out[i] = samples[j] * (1 - frac) + next * frac;
    }
  }
  return out;
}
