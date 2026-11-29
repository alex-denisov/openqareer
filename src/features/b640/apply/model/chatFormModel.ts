import { platformOf } from '../../responses/model/platform';
import { longDate, pluralRu } from '../../responses/model/responseRow';

/** «Ответьте на 2 вопроса»: главная кнопка ведёт к первому вопросу без ответа. */
export function chatAskLabel(missing: number): string {
  return `Ответьте на ${missing} ${pluralRu(missing, ['вопрос', 'вопроса', 'вопросов'])}`;
}

export interface ChatMetaInput {
  readonly appliedAt: string | null | undefined;
  readonly source: string | null | undefined;
  readonly receivedAt: string | null | undefined;
}

/** Строки шапки отклика: «отклик 10 ноября, hh.ru», «анкета в чате hh.ru 12 ноября». */
export function chatMeta({ appliedAt, source, receivedAt }: ChatMetaInput): readonly string[] {
  const applied = longDate(appliedAt);
  const received = longDate(receivedAt);
  // Площадка словами кандидата: «hh.ru (страница поиска)» и коды сбора сводятся к «hh.ru».
  const where = source?.trim() ? platformOf(source).label : null;
  return [
    ...(applied ? [where ? `отклик ${applied}, ${where}` : `отклик ${applied}`] : []),
    ...(received ? [`анкета в чате hh.ru ${received}`] : []),
  ];
}
