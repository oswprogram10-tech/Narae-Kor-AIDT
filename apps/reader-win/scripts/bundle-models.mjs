// 모델을 담은 윈도우 설치 파일을 만든다. 이 노트북(사용자 PC)에서만 돌려요.
//   npm run dist:win:student -- --models "D:\narae\training\asr\export"
//   npm run dist:win:teacher -- --models "D:\narae\training\asr\export"
// 모델은 AI Hub 「한국어 아동 음성」으로 학습해 국외 반출이 금지돼요. 그래서 GitHub Actions 같은 해외 서버(CI)에서는 거절해요.
// 하는 일: (1) CI 거절 (2) <export>/<id> 의 manifest.json 과 q8 파일 sha256 확인 (3) bundle/models 에 q8 파일만 복사
//          (4) electron-builder 설정을 덮어써서 extraResources 로 담기 (5) 결과 크기 출력.  --dry-run 이면 (4)(5)는 건너뛰어요.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const appDir = path.join(here, "..");

/** 판(edition)마다 담는 모델. 1단계 lite, 2단계 standard, 3단계 pro(교사용만) */
export const EDITIONS = {
  student: { label: "학생·일반용", models: ["narae-asr-lite", "narae-asr-standard"], file: (v) => `narae-reader-student-setup-${v}.exe` },
  teacher: { label: "교사용", models: ["narae-asr-lite", "narae-asr-standard", "narae-asr-pro"], file: (v) => `narae-reader-teacher-setup-${v}.exe` },
};
const REQUIRED_DOCS = ["MODEL_CARD.md", "LICENSE.txt"];
const NSIS_LIMIT = 2 * 1024 ** 3;

/** 인자 읽기. 잘못되면 { error } */
export function parseArgs(argv) {
  const out = { edition: null, models: null, dryRun: false, outDir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") out.dryRun = true;
    else if (a === "--edition" || a === "--models" || a === "--out") {
      const v = argv[++i];
      if (!v || v.startsWith("--")) return { error: `${a} 뒤에 값을 적어 주세요.` };
      if (a === "--edition") out.edition = v;
      else if (a === "--models") out.models = v;
      else out.outDir = v;
    } else return { error: `알 수 없는 인자예요: ${a}` };
  }
  if (!out.edition || !(out.edition in EDITIONS)) return { error: "--edition 은 student 또는 teacher 여야 해요." };
  if (!out.models) return { error: "--models 에 모델 export 폴더(narae-asr-lite 등이 들어 있는 곳)를 적어 주세요." };
  return { args: out };
}

/** 해외 서버(CI)에서는 모델을 담지 않는다. 거절하면 안내 문장 */
/** @param {Record<string, string | undefined>} env */
export function ciRefusal(env) {
  const on = (v) => !!v && v !== "false" && v !== "0";
  if (on(env.CI) || on(env.GITHUB_ACTIONS)) return "CI·GitHub Actions 같은 해외 서버에서는 모델을 담지 않아요(AI Hub 약관: 국외 반출 금지). 사용자 노트북에서 직접 실행해 주세요.";
  return null;
}

async function sha256File(file) {
  const h = createHash("sha256");
  for await (const c of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) h.update(c);
  return h.digest("hex");
}

/** q8 판에 담는 파일: manifest 전체에서 onnx/ 안의 q8(_quantized) 아닌 것(fp16 등)을 뺀 것 */
export function q8Files(manifest) {
  return manifest.files.filter((f) => !(f.path.startsWith("onnx/") && !f.path.endsWith("_quantized.onnx")));
}

function safeRel(p) {
  return typeof p === "string" && !!p && !p.startsWith("/") && !p.includes("\\") && !/^[a-zA-Z]:/.test(p) && !p.split("/").some((s) => s === ".." || s === "." || s === "");
}

function log(...a) {
  console.log(...a);
}

/** export 폴더의 모델 하나를 확인(sha256)하고 outRoot/<id> 에 q8 에 필요한 파일만 복사한다. 문제가 있으면 Error. */
export async function prepareModel(exportDir, id, outRoot) {
  const src = path.join(exportDir, id);
  if (!fs.existsSync(src)) throw new Error(`${id} 폴더가 없어요: ${src}`);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`${id}/manifest.json 을 읽지 못했어요.`);
  }
  if (!manifest || !Array.isArray(manifest.files)) throw new Error(`${id}/manifest.json 에 files 목록이 없어요.`);
  if (manifest.id && manifest.id !== id) throw new Error(`${id}/manifest.json 의 id(${manifest.id})가 폴더 이름과 달라요.`);
  for (const f of manifest.files) {
    if (!f || !safeRel(f.path) || !Number.isInteger(f.bytes) || !/^[0-9a-f]{64}$/i.test(String(f.sha256))) throw new Error(`${id}/manifest.json 에 맞지 않는 항목이 있어요.`);
  }
  const files = q8Files(manifest);
  const names = new Set(files.map((f) => f.path));
  for (const need of ["onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx", "config.json", "tokenizer.json", ...REQUIRED_DOCS]) {
    if (!names.has(need)) throw new Error(`${id}/manifest.json 에 ${need} 가 없어요(q8 모델에 꼭 필요해요).`);
  }
  const dest = path.join(outRoot, id);
  fs.mkdirSync(dest, { recursive: true });
  let bytes = 0;
  for (const f of files) {
    const from = path.join(src, ...f.path.split("/"));
    let st;
    try {
      st = fs.statSync(from);
    } catch {
      throw new Error(`${id}/${f.path} 파일이 없어요.`);
    }
    if (st.size !== f.bytes) throw new Error(`${id}/${f.path} 의 크기가 manifest.json 과 달라요(${st.size} / ${f.bytes}바이트). 설치 파일을 만들지 않아요.`);
    const got = await sha256File(from);
    if (got !== String(f.sha256).toLowerCase()) throw new Error(`${id}/${f.path} 의 sha256 이 manifest.json 과 달라요. 파일이 바뀌었거나 깨졌어요. 설치 파일을 만들지 않아요.`);
    const to = path.join(dest, ...f.path.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    if (fs.statSync(to).size !== f.bytes) throw new Error(`${id}/${f.path} 복사가 끝까지 되지 않았어요(디스크 공간을 확인해 주세요).`);
    bytes += f.bytes;
  }
  // 앱이 fp16 을 담긴 것으로 오판하지 않도록 manifest 는 그대로 두고 fp16 파일만 없앤다(앱은 파일이 있는 형식만 인정).
  fs.copyFileSync(path.join(src, "manifest.json"), path.join(dest, "manifest.json"));
  return { id, files: files.length, bytes };
}

/** 준비 폴더(outRoot)를 비우고 판에 맞는 모델들을 담는다 */
export async function prepareBundle({ edition, models, outRoot, onModel = () => {} }) {
  const ed = EDITIONS[edition];
  const exportDir = path.resolve(models);
  if (!fs.existsSync(exportDir)) throw new Error(`모델 폴더가 없어요: ${exportDir}`);
  fs.rmSync(outRoot, { recursive: true, force: true });
  const done = [];
  try {
    for (const id of ed.models) {
      const r = await prepareModel(exportDir, id, outRoot);
      onModel(r);
      done.push(r);
    }
  } catch (e) {
    fs.rmSync(outRoot, { recursive: true, force: true }); // 덜 된 모델이 남지 않게
    throw e;
  }
  return { models: done, totalBytes: done.reduce((a, m) => a + m.bytes, 0) };
}

/** package.json 의 build 설정에 이 판의 이름·extraResources 를 덮어쓴 설정 */
export function builderConfig({ edition, version, outRoot, pkgBuild }) {
  const ed = EDITIONS[edition];
  const cfg = JSON.parse(JSON.stringify(pkgBuild));
  cfg.extraResources = [{ from: outRoot, to: "models", filter: ["**/*"] }];
  cfg.win = { ...cfg.win, artifactName: ed.file(version).replace(version, "${version}").replace(/\.exe$/, ".${ext}") };
  return cfg;
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: "inherit", shell: false, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } });
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(args[0] ?? cmd)} 가 ${code} 로 끝났어요.`))));
  });
}

/** @param {string[]} argv @param {Record<string, string | undefined>} [env] */
export async function main(argv, env = process.env) {
  const refusal = ciRefusal(env);
  if (refusal) throw new Error(refusal);
  const parsed = parseArgs(argv);
  if (parsed.error) throw new Error(parsed.error);
  const { edition, models, dryRun, outDir } = parsed.args;
  const ed = EDITIONS[edition];
  const bundleDir = path.resolve(outDir ?? path.join(appDir, "bundle"));
  const outRoot = path.join(bundleDir, "models");
  log(`${ed.label} 설치 파일에 담을 모델: ${ed.models.join(", ")} (q8 만)`);
  const prep = await prepareBundle({
    edition,
    models,
    outRoot,
    onModel: (m) => log(`  확인·복사 끝: ${m.id} (${m.files}개 파일, ${(m.bytes / 1024 ** 2).toFixed(0)}MB)`),
  });
  const mb = prep.totalBytes / 1024 ** 2;
  log(`준비 폴더: ${outRoot} (모델 합계 ${mb.toFixed(0)}MB)`);
  if (prep.totalBytes > NSIS_LIMIT * 0.9) log("경고: 모델이 2GB 에 가까워요. 윈도우 설치 파일(NSIS)은 2GB 를 넘으면 만들 수 없어요.");
  const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
  const cfg = builderConfig({ edition, version: pkg.version, outRoot, pkgBuild: pkg.build });
  const cfgFile = path.join(bundleDir, `electron-builder.${edition}.json`);
  fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  const exeName = ed.file(pkg.version);
  if (dryRun) {
    log(`--dry-run: electron-builder 는 돌리지 않아요. 설정 파일: ${cfgFile}`);
    log(`만들어질 파일: ${path.join(appDir, "dist", exeName)}`);
    return { outRoot, cfgFile, exeName, prep };
  }
  log("앱을 빌드하는 중…");
  await run(process.execPath, [path.join(appDir, "build.mjs")], appDir);
  log("설치 파일을 만드는 중(몇 분 걸려요)…");
  await run(process.execPath, [path.join(appDir, "node_modules", "electron-builder", "cli.js"), "--win", "nsis", "--x64", "--publish", "never", "--config", cfgFile], appDir);
  const exe = path.join(appDir, "dist", exeName);
  if (!fs.existsSync(exe)) throw new Error(`설치 파일을 찾지 못했어요: ${exe}`);
  const size = fs.statSync(exe).size;
  log(`\n만들었어요: ${exe}\n크기: ${(size / 1024 ** 3).toFixed(2)}GB (${(size / 1024 ** 2).toFixed(0)}MB)`);
  if (size > NSIS_LIMIT) log("경고: 2GB 를 넘었어요. 이 설치 파일은 일부 환경에서 설치되지 않을 수 있어요.");
  log("이 파일은 GitHub·클라우드에 올리지 말고 USB·학교 내부망으로만 옮겨 주세요.");
  return { outRoot, cfgFile, exeName, prep, exe, size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`\n멈췄어요: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
