/** Скользящая сводка открытой беседы консультанта: один запечатанный текст на беседу. */
export const MIGRATION_CONSULTANT_DIALOG_SUMMARY = `
CREATE TABLE IF NOT EXISTS consultant_dialog_summaries (
  candidate_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  through_message_id TEXT NOT NULL,
  summary_cipher TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, conversation_id),
  FOREIGN KEY (candidate_id, conversation_id)
    REFERENCES consultant_conversations(candidate_id, id) ON DELETE CASCADE
) STRICT;
`;
