// 낭독 유창성 과제의 읽을 글(자체 창작). 학년대마다 2편. 실제 인물·기관·상표 이름이 없고, 숫자는 한글로 적는다(인식 모델의 표기 차이 방지).
// 어절 수는 공백으로 나눈 덩어리 수(splitEojeols 기준). 문단은 빈 줄(\n\n)로 나눌 수 있다.
import { gradeBandOf } from "../data/standards";

export type ReadAloudBand = "1-2" | "3-4" | "5-6";

export interface ReadAloudPassage {
  id: string;
  gradeBand: ReadAloudBand;
  title: string;
  text: string;
  source: "original";
  /** 어절 수(tests 가 실제 값과 같은지 검증한다) */
  eojeolCount: number;
}

/** 학년대별 어절 수 범위 */
export const READ_ALOUD_WORD_RANGE: Record<ReadAloudBand, { min: number; max: number }> = {
  "1-2": { min: 40, max: 60 },
  "3-4": { min: 60, max: 90 },
  "5-6": { min: 90, max: 130 },
};

export const READ_ALOUD_PASSAGES: readonly ReadAloudPassage[] = [
  {
    id: "ra-12-moon",
    gradeBand: "1-2",
    title: "토끼와 달님",
    text: "밤이 되자 아기 토끼가 마당으로 나왔어요. 하늘에는 동그란 달이 떠 있었어요. 토끼가 달에게 말했어요.\n\n\"달님, 너는 왜 나를 따라와?\" 달님은 빙긋 웃기만 했어요. 토끼가 풀숲으로 들어가도 달빛은 토끼 곁을 비추었어요. 토끼는 마음이 따뜻해졌어요. 이제 혼자여도 무섭지 않았어요. 토끼는 달님에게 손을 흔들고 잠자리로 돌아갔어요.",
    source: "original",
    eojeolCount: 43,
  },
  {
    id: "ra-12-rain",
    gradeBand: "1-2",
    title: "비 오는 날",
    text: "비가 오는 날에는 우산을 써요. 우산을 펴면 빗방울이 톡톡 소리를 내요. 길가의 작은 웅덩이에는 물이 고여 있어요.\n\n나는 장화를 신고 첨벙첨벙 걸어가요. 개구리도 신이 났는지 개굴개굴 노래를 불러요. 집에 돌아오면 젖은 우산을 활짝 펴서 말려요. 따뜻한 물로 손을 씻고 나면 기분이 좋아져요. 비 오는 날도 참 즐거워요.",
    source: "original",
    eojeolCount: 47,
  },
  {
    id: "ra-34-postbox",
    gradeBand: "3-4",
    title: "외로운 우체통",
    text: "산골 마을에 오래된 우체통이 하나 있었어요. 우체통은 날마다 편지를 기다렸지만, 찾아오는 사람은 거의 없었어요.\n\n어느 날 한 아이가 조심스럽게 다가와 작은 편지를 넣었어요. 우체통은 가슴이 두근거렸어요. 다음 날 아침, 우체부 아저씨가 와서 편지를 꺼내 갔어요. 며칠 뒤 아이는 먼 곳에 사는 할머니의 답장을 받고 활짝 웃었어요.\n\n그 모습을 보고 우체통은 생각했어요. '나는 마음과 마음을 이어 주는 일을 하는구나.' 그날부터 우체통은 더 이상 외롭지 않았답니다.",
    source: "original",
    eojeolCount: 64,
  },
  {
    id: "ra-34-bee",
    gradeBand: "3-4",
    title: "부지런한 꿀벌",
    text: "꿀벌은 꽃에서 꽃으로 날아다니며 꿀을 모아요. 꽃 속에 긴 입을 넣어 달콤한 즙을 빨아들이지요. 이때 다리에는 노란 꽃가루가 묻어요. 꿀벌이 다른 꽃으로 옮겨 가면 꽃가루가 그 꽃에 떨어져요. 덕분에 꽃은 열매를 맺을 수 있어요.\n\n벌집으로 돌아온 꿀벌은 춤을 추어서 친구들에게 꿀이 있는 곳을 알려 줘요. 동그라미를 그리며 추는 춤은 가까운 곳을, 꽁무니를 흔드는 춤은 먼 곳을 뜻해요. 작은 꿀벌이 부지런히 일하는 덕분에 우리는 맛있는 과일을 먹을 수 있어요.",
    source: "original",
    eojeolCount: 68,
  },
  {
    id: "ra-56-water",
    gradeBand: "5-6",
    title: "돌고 도는 물",
    text: "바닷물은 햇볕을 받으면 천천히 수증기로 변해 하늘로 올라가요. 수증기가 높은 곳에서 차가워지면 아주 작은 물방울이 되어 서로 뭉치는데, 이것이 우리가 보는 구름이에요.\n\n구름 속 물방울이 점점 커지고 무거워지면 더 이상 떠 있지 못하고 비나 눈이 되어 땅으로 떨어져요. 땅에 내린 빗물은 땅속으로 스며들기도 하고, 시냇물을 따라 강으로 흘러가기도 해요. 강물은 다시 바다로 모여들고, 바다에서는 또다시 물이 하늘로 올라가요.\n\n이처럼 물은 모습을 바꾸면서 끊임없이 돌고 돌아요. 이 일은 맑은 날에도 흐린 날에도 쉬지 않고 이어져요. 우리가 오늘 마신 물 한 잔도 아주 오래전 어느 바다를 떠돌던 물일지 몰라요. 그래서 물을 아껴 쓰는 일은 지구를 아끼는 일이기도 해요.",
    source: "original",
    eojeolCount: 96,
  },
  {
    id: "ra-56-lighthouse",
    gradeBand: "5-6",
    title: "등대의 불빛",
    text: "바닷가 절벽 위에 작은 등대가 서 있었어요. 등대지기 할아버지는 해가 지면 가장 먼저 등대의 불을 켰어요.\n\n어느 날 거센 바람이 몰아치고 파도가 하늘까지 솟아올랐어요. 할아버지는 낡은 계단을 한 걸음 한 걸음 올라가며 중얼거렸어요. \"오늘 밤은 누군가 이 불빛을 꼭 기다리고 있을 거야.\"\n\n먼바다에서는 작은 고깃배 한 척이 길을 잃고 흔들리고 있었어요. 배 위의 사람들은 안개 너머로 희미하게 반짝이는 빛을 발견했어요. 그들은 그 빛만 바라보며 노를 저었고, 마침내 무사히 항구에 닿았어요. 날이 밝자 할아버지는 지친 얼굴로 웃었어요. 보이지 않는 곳에서 한 일이었지만, 그 불빛은 누군가의 하루를 지켜 주었어요. 그 뒤로도 할아버지는 바람이 불든 비가 오든 한결같이 불을 밝혔어요.",
    source: "original",
    eojeolCount: 97,
  },
];

export function getReadAloudPassage(id: string | undefined | null): ReadAloudPassage | undefined {
  return READ_ALOUD_PASSAGES.find((p) => p.id === id);
}

/** 학년대의 낭독 글 */
export function readAloudPassagesForBand(band: ReadAloudBand): ReadAloudPassage[] {
  return READ_ALOUD_PASSAGES.filter((p) => p.gradeBand === band);
}

/** 학급 학년에 맞는 학년대(1~2·3~4·5~6) */
export function readAloudBandOfGrade(grade: number): ReadAloudBand {
  return gradeBandOf(grade);
}

/**
 * 낭독 과제의 성취기준 코드. 1~2학년 [2국02-01] 소리 내어 읽기, 3~4학년 [4국02-01] 유창하게 읽기.
 * 5~6학년 읽기에는 유창성·소리 내어 읽기를 직접 다룬 기준이 없어, 읽기 연습에 참여하는 태도를 다룬 [6국02-05]를 쓴다.
 */
export const READ_ALOUD_STANDARD: Record<ReadAloudBand, string> = {
  "1-2": "2국02-01",
  "3-4": "4국02-01",
  "5-6": "6국02-05",
};
