import { describe, expect, it } from 'vitest';
import { profileWorkplaces } from './profileWorkplaces';

describe('места работы профиля для годов опыта', () => {
  it('берёт должность, команду и тексты описания и пунктов из памяти', () => {
    const places = profileWorkplaces({
      memory: [
        { id: 'm1', statement: 'Owned budgeting' },
        { id: 'm2', statement: 'Led 9 engineers' },
      ] as never,
      resume: {
        draft: {
          experience: [
            {
              id: 'e1',
              chronologyMemoryId: 'c1',
              title: 'IT Lead',
              startDate: '2012-12',
              endDate: '2016-07',
              current: false,
              bulletMemoryIds: ['m2', 'gone'],
              descriptionMemoryId: 'm1',
              teamSize: 9,
            },
          ],
        },
      } as never,
    });
    expect(places).toEqual([
      {
        startDate: '2012-12',
        endDate: '2016-07',
        current: false,
        title: 'IT Lead',
        teamSize: 9,
        texts: ['Owned budgeting', 'Led 9 engineers'],
      },
    ]);
  });
});
