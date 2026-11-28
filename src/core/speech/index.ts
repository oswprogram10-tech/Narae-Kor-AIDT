// 낭독 음성 인식 모델 목록 핵심부 공개 API.
export {
  DEFAULT_SPEECH_MODEL,
  SPEECH_ATTRIBUTION,
  SPEECH_BENCH_FAST_MS,
  SPEECH_BENCH_FAST_MS_WEBGPU,
  SPEECH_MIN_CORES_TIER2,
  SPEECH_MIN_MEMORY_GB_TIER2,
  SPEECH_TIER3_CPU_MAX_RTF,
  SPEECH_TIER3_CPU_MIN_CORES,
  SPEECH_TIER3_CPU_MIN_MEMORY_GB,
  SPEECH_TIER3_OVER_TIER1,
  SPEECH_MODELS,
  canUseTier3,
  chooseSpeechTier,
  defaultModelForTier,
  getSpeechModel,
  speechModelFileUrl,
  speechModelFiles,
  type SpeechDtype,
  type SpeechModelInfo,
  type SpeechProbe,
  type SpeechTier,
  type Tier3Availability,
  type Tier3Requires,
  type TierChoice,
} from "./catalog";

// 디코딩 보호 장치(호출 옵션 + 반복 후처리).
export {
  DEFAULT_MAX_TOKENS_PER_SEC,
  WHISPER_CHUNK_SECONDS,
  WHISPER_MAX_NEW_TOKENS,
  collapseRepeats,
  whisperCallOptions,
  type WhisperDecodeOptions,
} from "./decode";
