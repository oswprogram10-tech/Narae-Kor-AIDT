// 낭독 유창성 과제 핵심부 공개 API.
export {
  READ_ALOUD_PASSAGES,
  READ_ALOUD_STANDARD,
  READ_ALOUD_WORD_RANGE,
  getReadAloudPassage,
  readAloudBandOfGrade,
  readAloudPassagesForBand,
  type ReadAloudBand,
  type ReadAloudPassage,
} from "./passages";
export { resampleTo16k, trimSilence, type TrimOptions, type TrimResult } from "./audio";
export { applySelfCheck, readAloudEojeols, scoreReading, type ReadingScore, type SelfCheckResult } from "./score";
export {
  READ_ALOUD_MAX_ATTEMPTS,
  READ_SECONDS_MAX,
  READ_SECONDS_MIN,
  WCPM_MAX,
  validateAttempt,
  type AttemptValidation,
  type ReadAloudAttemptInput,
} from "./result";
export {
  buildAttemptPayload,
  buildSelfAttemptPayload,
  chooseReadAloudModel,
  type AppInstalledModel,
  type EngineRecord,
  type ReadAloudAsrChoice,
  type ReadAloudModelChoice,
} from "./engine-choice";
export { readAloudDisplay, type DisplayToken } from "./display";
