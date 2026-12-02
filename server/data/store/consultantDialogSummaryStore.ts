import type { DatabaseSync } from 'node:sqlite';
import type { CoachTurnInput } from '../../domain/coach';
import {
  DIALOG_SUMMARY_MAX_CHARS,
  DIALOG_SUMMARY_REFRESH_AFTER,
  buildDialogSummaryInput,
  uncoveredEvicted,
  type DialogSummary,
} from '../../domain/coachDialogSummary';
import { SealedText } from '../sealedText';
import type { ConsultantHistoryStore } from './consultantHistoryStore';

export interface DialogSummaryTask {
  readonly conversationId: string;
  /** Последняя реплика, которую сводка покроет после сохранения. */
  readonly throughMessageId: string;
  readonly input: CoachTurnInput;
}

const associatedData = (candidateId: string, conversationId: string, throughMessageId: string) =>
  `candidate:${candidateId}:consultant-dialog-summary:${conversationId}:${throughMessageId}`;

/** Скользящая сводка открытой беседы: хранится запечатанной, как сводки закрытых бесед. */
export class ConsultantDialogSummaryStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly sealedText: SealedText,
    private readonly history: Pick<ConsultantHistoryStore, 'conversationOfTurn' | 'conversationMessages'>,
  ) {}

  /** Сводка для входа хода; `applied`, если окно уже не показывает начало беседы. */
  forTurn(candidateId: string, conversationId: string, windowCount: number): DialogSummary | undefined {
    const summary = this.read(candidateId, conversationId);
    if (!summary) return undefined;
    const total = this.history.conversationMessages(candidateId, conversationId).length;
    return total > windowCount ? { ...summary, applied: true } : summary;
  }

  /**
   * Что свернуть после хода `key`: реплики, ушедшие из окна (`keptCount` последних реплик хода
   * остались) и ещё не вошедшие в сводку. Меньше порога — `null`: сводка обновляется раз в несколько ходов.
   */
  plan(
    candidateId: string,
    key: string,
    keptCount: number,
    identity: Pick<CoachTurnInput, 'dataClass' | 'locale'>,
  ): DialogSummaryTask | null {
    const conversationId = this.history.conversationOfTurn(candidateId, key);
    if (!conversationId) return null;
    const all = this.history.conversationMessages(candidateId, conversationId);
    // В беседе уже лежит ответ этого хода; во входе хода его не было.
    const evictedCount = all.length - 1 - keptCount;
    const current = this.read(candidateId, conversationId);
    const folded = uncoveredEvicted(all, evictedCount, current);
    const last = folded[folded.length - 1];
    if (!last || folded.length < DIALOG_SUMMARY_REFRESH_AFTER) return null;
    return {
      conversationId,
      throughMessageId: last.id,
      input: buildDialogSummaryInput({ candidateReference: candidateId, ...identity }, current?.text, folded),
    };
  }

  save(candidateId: string, task: DialogSummaryTask, text: string): boolean {
    const summary = text.trim().slice(0, DIALOG_SUMMARY_MAX_CHARS);
    if (!summary) return false;
    const cipher = this.sealedText.seal(
      summary,
      associatedData(candidateId, task.conversationId, task.throughMessageId),
    );
    return (
      this.database
        .prepare(
          `INSERT INTO consultant_dialog_summaries
             (candidate_id, conversation_id, through_message_id, summary_cipher, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (candidate_id, conversation_id) DO UPDATE SET
             through_message_id = excluded.through_message_id,
             summary_cipher = excluded.summary_cipher,
             updated_at = excluded.updated_at`,
        )
        .run(candidateId, task.conversationId, task.throughMessageId, cipher, new Date().toISOString()).changes === 1
    );
  }

  private read(candidateId: string, conversationId: string): DialogSummary | undefined {
    const row = this.database
      .prepare(
        'SELECT through_message_id, summary_cipher FROM consultant_dialog_summaries WHERE candidate_id = ? AND conversation_id = ?',
      )
      .get(candidateId, conversationId) as { through_message_id: string; summary_cipher: string } | undefined;
    if (!row) return undefined;
    return {
      throughMessageId: row.through_message_id,
      text: this.sealedText.open(
        row.summary_cipher,
        associatedData(candidateId, conversationId, row.through_message_id),
      ),
    };
  }
}
