import type { DatabaseSync } from 'node:sqlite';
import type { CoachMessage, CoachTurnInput } from '../../domain/coach';
import {
  DIALOG_SUMMARY_MAX_CHARS,
  DIALOG_WINDOW_MAX,
  buildDialogSummaryInput,
  foldBatch,
  type DialogSummary,
} from '../../domain/coachDialogSummary';
import type { CoachProviderResult } from '../../providers/coachProvider';
import { SealedText } from '../sealedText';
import type { ConsultantHistoryStore } from './consultantHistoryStore';
import { messageAssociatedData } from './shared';

export interface DialogSummaryTask {
  readonly conversationId: string;
  /** Последняя реплика, которую сводка покроет после сохранения: по реально поданным модели. */
  readonly throughMessageId: string;
  readonly input: CoachTurnInput;
  /** Текст прежней сводки: нужен защите от потери фактов и просьбе сжать. */
  readonly previousText?: string;
}

const associatedData = (candidateId: string, conversationId: string, throughMessageId: string) =>
  `candidate:${candidateId}:consultant-dialog-summary:${conversationId}:${throughMessageId}`;

/** Скользящая сводка открытой беседы: хранится запечатанной, как сводки закрытых бесед. */
export class ConsultantDialogSummaryStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly sealedText: SealedText,
    private readonly history: Pick<ConsultantHistoryStore, 'conversationOfTurn'>,
  ) {}

  /** Сводка для хода. Нечитаемая запись ход не ломает: он идёт без сводки, код ошибки в журнал. */
  read(candidateId: string, conversationId: string): DialogSummary | undefined {
    const row = this.row(candidateId, conversationId);
    if (!row) return undefined;
    try {
      return {
        throughMessageId: row.through_message_id,
        text: this.sealedText.open(row.summary_cipher, associatedData(candidateId, conversationId, row.through_message_id)),
      };
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'consultant-dialog-summary-unreadable',
          conversationId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
        }),
      );
      return undefined;
    }
  }

  /**
   * Что свернуть после хода `key`: самые старые реплики после сводки, когда окно доросло до
   * верхней границы. Считает строки без расшифровки, расшифровывает только пачку.
   */
  plan(
    candidateId: string,
    key: string,
    identity: Pick<CoachTurnInput, 'dataClass' | 'locale'>,
  ): DialogSummaryTask | null {
    const conversationId = this.history.conversationOfTurn(candidateId, key);
    if (!conversationId) return null;
    const current = this.read(candidateId, conversationId);
    const after = this.ordinalOf(candidateId, conversationId, current?.throughMessageId);
    if (this.countAfter(candidateId, conversationId, after) < DIALOG_WINDOW_MAX) return null;
    const batch = foldBatch(this.messagesAfter(candidateId, conversationId, after));
    const last = batch[batch.length - 1];
    if (!last) return null;
    return {
      conversationId,
      throughMessageId: last.id,
      input: buildDialogSummaryInput({ candidateReference: candidateId, ...identity }, current?.text, batch),
      ...(current ? { previousText: current.text } : {}),
    };
  }

  /** Длиннее предела не сохраняем: обрезка с конца съела бы «Отклонено» и «Открыто». */
  save(candidateId: string, task: DialogSummaryTask, result: CoachProviderResult): boolean {
    const text = result.result.message.trim();
    if (!text || text.length > DIALOG_SUMMARY_MAX_CHARS) return false;
    // Оптимистичная проверка: сводка, покрывающая меньше уже сохранённой, не затирает её.
    const stored = this.row(candidateId, task.conversationId);
    if (stored && this.ordinalOf(candidateId, task.conversationId, stored.through_message_id) > this.ordinalOf(candidateId, task.conversationId, task.throughMessageId)) {
      return false;
    }
    const cipher = this.sealedText.seal(text, associatedData(candidateId, task.conversationId, task.throughMessageId));
    const cost = result.usage.costUsd ?? 0;
    return (
      this.database
        .prepare(
          `INSERT INTO consultant_dialog_summaries
             (candidate_id, conversation_id, through_message_id, summary_cipher,
              provider, model, input_tokens, output_tokens, cost_usd, updated_at,
              fold_count, total_input_tokens, total_output_tokens, total_cost_usd)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
           ON CONFLICT (candidate_id, conversation_id) DO UPDATE SET
             through_message_id = excluded.through_message_id,
             summary_cipher = excluded.summary_cipher,
             provider = excluded.provider, model = excluded.model,
             input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
             cost_usd = excluded.cost_usd, updated_at = excluded.updated_at,
             fold_count = fold_count + 1,
             total_input_tokens = total_input_tokens + excluded.total_input_tokens,
             total_output_tokens = total_output_tokens + excluded.total_output_tokens,
             total_cost_usd = total_cost_usd + excluded.total_cost_usd`,
        )
        .run(
          candidateId,
          task.conversationId,
          task.throughMessageId,
          cipher,
          result.provider,
          result.model,
          result.usage.inputTokens,
          result.usage.outputTokens,
          result.usage.costUsd ?? null,
          new Date().toISOString(),
          result.usage.inputTokens,
          result.usage.outputTokens,
          cost,
        ).changes === 1
    );
  }

  private row(candidateId: string, conversationId: string) {
    return this.database
      .prepare(
        'SELECT through_message_id, summary_cipher FROM consultant_dialog_summaries WHERE candidate_id = ? AND conversation_id = ?',
      )
      .get(candidateId, conversationId) as { through_message_id: string; summary_cipher: string } | undefined;
  }

  private ordinalOf(candidateId: string, conversationId: string, messageId: string | undefined): number {
    if (!messageId) return 0;
    const row = this.database
      .prepare(
        'SELECT ordinal FROM consultant_conversation_messages WHERE candidate_id = ? AND conversation_id = ? AND message_id = ?',
      )
      .get(candidateId, conversationId, messageId) as { ordinal: number } | undefined;
    return row?.ordinal ?? 0;
  }

  private countAfter(candidateId: string, conversationId: string, ordinal: number): number {
    const row = this.database
      .prepare(
        'SELECT COUNT(*) AS n FROM consultant_conversation_messages WHERE candidate_id = ? AND conversation_id = ? AND ordinal > ?',
      )
      .get(candidateId, conversationId, ordinal) as { n: number };
    return row.n;
  }

  private messagesAfter(candidateId: string, conversationId: string, ordinal: number): CoachMessage[] {
    const rows = this.database
      .prepare(
        `SELECT cm.message_id AS id, cm.role, m.body_cipher
         FROM consultant_conversation_messages cm
         JOIN messages m ON m.candidate_id = cm.candidate_id AND m.id = cm.message_id
         WHERE cm.candidate_id = ? AND cm.conversation_id = ? AND cm.ordinal > ?
         ORDER BY cm.ordinal LIMIT ?`,
      )
      .all(candidateId, conversationId, ordinal, DIALOG_WINDOW_MAX) as unknown as Array<{
      id: string;
      role: CoachMessage['role'];
      body_cipher: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: this.sealedText.open(row.body_cipher, messageAssociatedData(candidateId, row.id)),
    }));
  }
}
