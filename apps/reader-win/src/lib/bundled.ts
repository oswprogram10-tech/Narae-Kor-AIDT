// 설치 파일에 함께 담긴 모델(읽기 전용)과 사용자가 따로 설치한 모델(userData/models)을 합치는 순수 규칙.
// 파일 입출력은 main/bundled.ts, 여기는 판단만 한다(테스트하기 쉽게).
import type { SpeechDtype, SpeechModelInfo } from "../../../../src/core/speech";
import { planInstall, type Manifest } from "./manifest";

export type ModelSource = "user" | "bundled";

/** 같은 형식이 두 곳에 있으면 사용자가 따로 설치한 것을 먼저 쓴다. 어느 쪽에도 없으면 null. */
export function chooseModelSource(dtype: SpeechDtype, userDtypes: readonly SpeechDtype[], bundledUsable: readonly SpeechDtype[]): ModelSource | null {
  if (userDtypes.includes(dtype)) return "user";
  if (bundledUsable.includes(dtype)) return "bundled";
  return null;
}

export interface MergedModelState {
  /** 쓸 수 있는 형식(두 곳 합침) */
  installed: SpeechDtype[];
  /** 사용자가 따로 설치한 형식(지울 수 있는 것) */
  userInstalled: SpeechDtype[];
  /** 함께 담긴 형식 중 쓸 수 있는 것(손상이면 비어 있음) */
  bundled: SpeechDtype[];
}

export function mergeModelState(user: readonly SpeechDtype[], bundledUsable: readonly SpeechDtype[]): MergedModelState {
  const installed = (["q8", "fp16"] as const).filter((d) => user.includes(d) || bundledUsable.includes(d));
  return { installed, userInstalled: [...user], bundled: [...bundledUsable] };
}

/** 지우기를 거절해야 하면 안내 문장, 지울 수 있으면 null */
export function removeRefusal(userInstalled: readonly SpeechDtype[], bundled: readonly SpeechDtype[]): string | null {
  if (userInstalled.length === 0 && bundled.length > 0) return "설치 파일에 함께 담긴 모델은 지울 수 없어요. 앱을 지우면 같이 사라져요.";
  return null;
}

/**
 * manifest와 실제 파일 크기를 견준다(싼 검사: 매번). 이 모델·형식에 필요한 파일만 본다.
 * 같으면 null, 다르면 안내 문장. actualBytes는 파일이 없으면 null.
 */
export function compareBundledSizes(model: SpeechModelInfo, dtype: SpeechDtype, manifest: Manifest, actualBytes: (rel: string) => number | null): string | null {
  const plan = planInstall(model, dtype, manifest);
  if (!plan.ok) return plan.error;
  for (const f of plan.plan.files) {
    const got = actualBytes(f.path);
    if (got === null) return `함께 담긴 ${model.label}의 ${f.path} 파일이 없어요.`;
    if (got !== f.bytes) return `함께 담긴 ${model.label}의 ${f.path} 크기가 달라요(${got}바이트, 기대 ${f.bytes}바이트). 설치 파일이 깨졌을 수 있어요. 다시 설치해 주세요.`;
  }
  return null;
}

/** 큰 파일 sha256 확인을 건너뛸 수 있는지 판단하는 표시(파일 크기·수정 시각이 그대로면 같은 값) */
export function bundledSignature(entries: ReadonlyArray<{ path: string; bytes: number; sha256: string; mtimeMs: number }>, appVersion: string): string {
  return [appVersion, ...entries.map((e) => `${e.path}:${e.bytes}:${e.sha256.slice(0, 16)}:${Math.round(e.mtimeMs)}`)].join("|");
}
