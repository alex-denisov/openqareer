/** Скользящая сводка открытой беседы консультанта: один запечатанный текст на беседу и расход на неё. */
export const MIGRATION_CONSULTANT_DIALOG_SUMMARY = `
CREATE TABLE IF NOT EXISTS consultant_dialog_summaries (
  candidate_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  through_message_id TEXT NOT NULL,
  summary_cipher TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  cost_usd REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, conversation_id),
  FOREIGN KEY (candidate_id, conversation_id)
    REFERENCES consultant_conversations(candidate_id, id) ON DELETE CASCADE
) STRICT;
`;
