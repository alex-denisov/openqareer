/** Скользящая сводка открытой беседы консультанта: один запечатанный текст на беседу; расход последней свёртки и суммарный по беседе. */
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
  fold_count INTEGER NOT NULL DEFAULT 1 CHECK (fold_count > 0),
  total_input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_input_tokens >= 0),
  total_output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_output_tokens >= 0),
  total_cost_usd REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, conversation_id),
  FOREIGN KEY (candidate_id, conversation_id)
    REFERENCES consultant_conversations(candidate_id, id) ON DELETE CASCADE
) STRICT;
`;
