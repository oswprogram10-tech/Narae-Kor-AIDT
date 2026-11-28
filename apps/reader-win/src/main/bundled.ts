// 설치 폴더의 resources/models/<id>/ (electron-builder extraResources)에 함께 담긴 모델을 읽는다. 읽기 전용: 쓰거나 지우지 않는다.
// 무결성: 파일 크기는 상태를 볼 때마다, sha256은 처음 한 번(앱 시작 때 백그라운드) 확인하고 결과(참/거짓)만 userData에 기억한다.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { SPEECH_MODELS, speechModelFiles, type SpeechDtype, type SpeechModelInfo } from "../../../../src/core/speech";
import { bundledSignature, compareBundledSizes } from "../lib/bundled";
import { parseManifest, planInstall, type Manifest } from "../lib/manifest";

export interface BundledState {
  /** 함께 담긴 형식 중 쓸 수 있는 것 */
  usable: SpeechDtype[];
  /** 손상·확인 실패 안내(해요체). 없으면 "" */
  problem: string;
  /** sha256 확인이 아직 끝나지 않았으면 true */
  checking: boolean;
}

const CHECK_FILE = "bundled-check.json";

type HashResult = { state: "ok" } | { state: "bad"; message: string };
const hashResults = new Map<string, HashResult>();
let ready: Promise<void> = Promise.resolve();
let startedFor: string | null = null;

function readManifest(dir: string): Manifest | null {
  try {
    const parsed = parseManifest(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")));
    return parsed.ok ? parsed.manifest : null;
  } catch {
    return null;
  }
}

function sizeOf(dir: string): (rel: string) => number | null {
  return (rel) => {
    try {
      const st = fs.statSync(path.join(dir, rel));
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  };
}

/** 함께 담긴 모델 중 이 형식의 onnx 파일이 하나라도 있으면 '담긴 것'으로 본다(fp16 은 일부러 안 담는다). */
function presentDtypes(dir: string, model: SpeechModelInfo): SpeechDtype[] {
  return model.dtypes.filter((d) => speechModelFiles(model, d).some((f) => f.startsWith("onnx/") && fs.existsSync(path.join(dir, f))));
}

export function bundledState(bundledDir: string | null, model: SpeechModelInfo): BundledState {
  const none: BundledState = { usable: [], problem: "", checking: false };
  if (!bundledDir) return none;
  const dir = path.join(bundledDir, model.id);
  const present = presentDtypes(dir, model);
  if (!present.length) return none;
  const manifest = readManifest(dir);
  if (!manifest) return { usable: [], problem: `함께 담긴 ${model.label}의 manifest.json을 읽지 못해서 쓰지 않아요. 다시 설치해 주세요.`, checking: false };
  const usable: SpeechDtype[] = [];
  let problem = "";
  let checking = false;
  for (const d of present) {
    const sizeProblem = compareBundledSizes(model, d, manifest, sizeOf(dir));
    if (sizeProblem) {
      problem ||= sizeProblem;
      continue;
    }
    const h = hashResults.get(`${model.id}|${d}`);
    if (h?.state === "bad") {
      problem ||= h.message;
      continue;
    }
    if (!h) checking = true;
    usable.push(d);
  }
  return { usable, problem, checking };
}

/** 인식을 시작하기 전에 sha256 확인이 끝나길 기다린다 */
export function bundledVerified(): Promise<void> {
  return ready;
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** 앱 시작 때 한 번 부른다(기다리지 않아도 돼요). 이미 맞다고 기억한 것은 크기·수정 시각이 같으면 건너뛴다. */
export function startBundledVerification(bundledDir: string | null, userDataDir: string, appVersion: string): Promise<void> {
  if (!bundledDir || startedFor === bundledDir) return ready;
  startedFor = bundledDir;
  hashResults.clear(); // 폴더가 바뀌면(시험·개발) 처음부터
  ready = (async () => {
    const checkFile = path.join(userDataDir, CHECK_FILE);
    let remembered: Record<string, string> = {};
    try {
      remembered = JSON.parse(fs.readFileSync(checkFile, "utf8")) as Record<string, string>;
    } catch {
      /* 처음 */
    }
    const next: Record<string, string> = {};
    for (const model of SPEECH_MODELS) {
      const dir = path.join(bundledDir, model.id);
      const manifest = readManifest(dir);
      if (!manifest) continue;
      for (const d of presentDtypes(dir, model)) {
        const key = `${model.id}|${d}`;
        if (compareBundledSizes(model, d, manifest, sizeOf(dir))) continue; // 크기부터 틀리면 상태에서 이미 거절
        const plan = planInstall(model, d, manifest);
        if (!plan.ok) continue;
        const sig = bundledSignature(
          plan.plan.files.map((f) => ({ ...f, mtimeMs: fs.statSync(path.join(dir, f.path)).mtimeMs })),
          appVersion,
        );
        if (remembered[key] === sig) {
          hashResults.set(key, { state: "ok" });
          next[key] = sig;
          continue;
        }
        let bad = "";
        for (const f of plan.plan.files) {
          let got = "";
          try {
            got = await hashFile(path.join(dir, f.path));
          } catch {
            bad = `함께 담긴 ${model.label}의 ${f.path}를 읽지 못했어요.`;
            break;
          }
          if (got !== f.sha256) {
            bad = `함께 담긴 ${model.label}의 ${f.path}가 manifest.json의 sha256과 달라요. 파일이 깨졌을 수 있어서 쓰지 않아요. 다시 설치해 주세요.`;
            break;
          }
        }
        if (bad) hashResults.set(key, { state: "bad", message: bad });
        else {
          hashResults.set(key, { state: "ok" });
          next[key] = sig;
        }
      }
    }
    try {
      fs.writeFileSync(checkFile, JSON.stringify(next));
    } catch {
      /* 기억하지 못해도 다음에 다시 확인하면 돼요 */
    }
  })();
  return ready;
}
