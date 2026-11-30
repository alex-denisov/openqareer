import { describe, expect, it } from 'vitest';
import { EMPTY_RESUME_DRAFT, type ResumeDraft } from './resumeDraft';
import { diffProfileDrafts } from './profileChangeDiff';

const place = (patch: Record<string, unknown>) =>
  ({
    ...EMPTY_RESUME_DRAFT,
    experience: [
      {
        id: 'e1',
        chronologyMemoryId: 'c1',
        employer: 'Гринкод',
        title: 'CTO',
        current: true,
        bulletMemoryIds: [],
        ...patch,
      },
    ],
  }) as unknown as ResumeDraft;

describe('журнал правок: служебные поля', () => {
  it('правка только служебных ссылок не пишется', () => {
    const before = place({});
    const after = place({
      chronologyMemoryId: 'c2',
      employerLogoMediaId: 'm1',
      employerGroupKey: 'g',
    });
    expect(diffProfileDrafts(before, after)).toEqual([]);
  });

  it('видимое поле рядом со служебным — правка пишется', () => {
    const changes = diffProfileDrafts(place({}), place({ title: 'VP', chronologyMemoryId: 'c2' }));
    expect(changes).toHaveLength(1);
  });

  it('строки результата (bulletMemoryIds) — содержимое места, правка пишется', () => {
    expect(diffProfileDrafts(place({}), place({ bulletMemoryIds: ['m1'] }))).toHaveLength(1);
  });
});
