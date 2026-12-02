import { useCallback, useEffect, useRef } from 'react';
import type { MatchedVacancyItem } from '../../../coach/cabinetTypes';
import { useToast } from '../../kit';
import { isSaved, type VacancyLinks } from '../vacancyLinks';

const FAILED = 'Не удалось изменить сохранённые. Попробуйте ещё раз.';

function reasonText(reason: unknown): string {
  return reason instanceof Error && reason.message ? reason.message : FAILED;
}

/** ☆ в строке; убранную из сохранённых вакансию возвращает «Отменить» в тосте (g17z). */
export function useSavedToggle(links: VacancyLinks): (item: MatchedVacancyItem) => void {
  const toast = useToast();
  const latest = useRef(links);
  useEffect(() => {
    latest.current = links;
  }, [links]);
  return useCallback(
    (item) => {
      const wasSaved = isSaved(links.byCluster.get(item.cluster.id));
      const fail = (reason: unknown) => toast.show({ text: reasonText(reason) });
      links
        .toggleSaved(item.cluster)
        .then(() => {
          if (!wasSaved) return;
          // Вторая отметка возвращает вакансию из архива, как первый щелчок по ☆.
          toast.show({
            text: 'Убрано из сохранённых',
            undo: {
              label: 'Отменить',
              onUndo: () => void latest.current.toggleSaved(item.cluster).catch(fail),
            },
          });
        })
        .catch(fail);
    },
    [links, toast],
  );
}
