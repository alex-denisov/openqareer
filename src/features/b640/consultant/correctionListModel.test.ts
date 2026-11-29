import { describe, expect, it } from 'vitest';
import type { FactCorrectionProposal } from '../../../../shared/factCorrection';
import { afterApplied, uniqueProposals } from './correctionListModel';

const card = (
  kind: 'about' | 'memory' | 'project',
  id: string,
  before: string,
): FactCorrectionProposal =>
  ({
    target: kind === 'about' ? { kind } : { kind, id },
    before,
    after: `${before}!`,
    place: id,
  }) as FactCorrectionProposal;

const ABOUT = card('about', 'О себе', 'SLA 99.5%+');
const ITIL = card('project', 'p3', 'ITIL 99.5–100%');
const BULLET = card('memory', 'm1', 'Achieved 99.5–100%');

// Приёмка 29.11: после «Применить» ×3 под карточками встали 3 повторные карточки уже применённых записей.
describe('B796: карточки «Было/Станет» пересчитываются после каждого «Применить»', () => {
  it('запись, изменённая правкой, пропадает из списка, новые предложения без повторов', () => {
    const outcome = {
      id: 'c1',
      changes: [{ target: ITIL.target, before: ITIL.before, after: ITIL.after }, { ...BULLET }],
      proposals: [ABOUT, ITIL, card('memory', 'm9', 'Uptime 99.5%')],
    };
    const next = afterApplied([ITIL, ABOUT, BULLET], ITIL, outcome, new Set());
    expect(next.map(({ place }) => place)).toEqual(['p3', 'О себе', 'm9']);
  });

  it('уже применённая запись снова не предлагается', () => {
    const applied = new Set(['about:']);
    const next = afterApplied([ITIL], ITIL, { changes: [ITIL], proposals: [ABOUT] }, applied);
    expect(next).toEqual([ITIL]);
  });

  it('одна запись из нескольких сохранений — одна карточка', () => {
    expect(uniqueProposals([ABOUT, BULLET, { ...ABOUT, before: 'SLA 99.5%+ ' }])).toEqual([
      ABOUT,
      BULLET,
    ]);
  });
});
