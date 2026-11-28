/**
 * The status composer: a mission's status file from what the stores hold,
 * with an account of how each field was decided. Pure; nothing publishes
 * what it returns. See "The status composer" in the package README.
 */
export {
  composeStatus,
  type Account,
  type ComposerAnswer,
  type ComposerInput,
  type FieldAccount,
  type GeneratedRecordAnswer,
  type ProjectChoice,
  type RefusalCode,
  type SettingsEntry,
  type ToAlert,
} from "./compose-status";
