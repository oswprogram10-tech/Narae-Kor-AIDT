// 앱 창이 어디를 열지 정하는 순수 함수. renderer는 주소를 넘기지 못하고, main이 설정의 serverUrl만 연다.
import { APP_ORIGIN } from "./allowlist";
import type { ReaderSettings } from "./settings";

export const HOME_URL = `${APP_ORIGIN}/index.html`;

export type OpenServerResult = { ok: true; url: string } | { ok: false; error: string };

/** "국어나래 열기": 설정에 serverUrl이 있을 때만 그 주소를 돌려준다. */
export function resolveServerUrl(s: Pick<ReaderSettings, "serverUrl">): OpenServerResult {
  if (!s.serverUrl) return { ok: false, error: "설정 파일에 웹 서버 주소(serverUrl)가 없어요." };
  return { ok: true, url: s.serverUrl };
}

/** 앱을 켤 때 처음 여는 주소: openServerOnStart가 켜져 있고 serverUrl이 있으면 웹, 아니면 앱 자체 화면. */
export function startUrl(s: Pick<ReaderSettings, "serverUrl" | "openServerOnStart">): string {
  if (s.openServerOnStart) {
    const r = resolveServerUrl(s);
    if (r.ok) return r.url;
  }
  return HOME_URL;
}
