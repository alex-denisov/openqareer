import { startEarlyRead } from '../../shell/earlyRead';
import { NodeStub } from '../shell/NodeStub';
import type { SectionProps } from '../sections';
import { LegacyRedirect } from './LegacyRedirect';
import { buildNodePath } from '../routes';
import { loadResponses, ResponsesScreen } from './ResponsesScreen';
import { ReviewScreen } from './ReviewScreen';
import './responses.css';
import { useB640Title } from '../kit/useB640Title';

/** B792: список откликов — рядом с вопросом о сессии. */
export function preload(code: string): void {
  if (code === 'o01' || code === 'o01c') startEarlyRead(loadResponses);
}

/** Вход раздела «Отклики»: экран по коду узла (см. ../README.md). */
export default function Section({ node, params }: SectionProps) {
  useB640Title('Отклики');
  switch (node.code) {
    case 'o01':
      return <ResponsesScreen nodeCode="o01" openId={null} />;
    case 'o01c':
      // `/app/responses/wanted`: «Хочу в компанию» переехало в «Вакансии › Компании и люди».
      if (params.responseId === 'wanted') return <LegacyRedirect to={buildNodePath('o08')} />;
      return <ResponsesScreen nodeCode="o01c" openId={params.responseId ?? null} />;
    case 'o01e':
      // Воронка стала полосой над списком «Откликов».
      return <LegacyRedirect to={buildNodePath('o01')} />;
    case 'o07':
      return <ReviewScreen />;
    default:
      return <NodeStub node={node} />;
  }
}
