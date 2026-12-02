import { useEffect, useState } from 'react';
import type { HintSection } from '../../../../shared/sectionHints';
import { getResumeStudio } from '../../resume/resumeApi';
import { getSectionHints, markSectionHintShown } from './hintsApi';
import { pickHintSteps, type HintCandidateState, type HintStep } from './hintSteps';
import { resolveTarget } from './hintTargets';

/** Разделы, с которыми в этой вкладке уже всё решено: повторного чтения не нужно. */
const settled = new Set<HintSection>();

const POLL_MS = 150;
const GIVE_UP_MS = 5000;
const SETTLE_MS = 400;
/** Меньше двух шагов — не подсказка раздела, а одинокая реплика: не показываем. */
const MIN_STEPS = 2;

/** Опыт и роль знает черновик резюме; не прочитался — считаем, что есть, и не навязываем шаг. */
async function resumeFacts(): Promise<Pick<HintCandidateState, 'hasExperience' | 'hasRole'>> {
  try {
    const { draft } = await getResumeStudio();
    return {
      hasExperience: (draft?.experience.length ?? 0) > 0,
      hasRole: Boolean(draft?.targetRole?.trim()),
    };
  } catch {
    return { hasExperience: true, hasRole: true };
  }
}

/** Ждёт, пока в вёрстке появятся цели хотя бы двух шагов; потом отдаёт шаги с целью на экране. */
function whenTargetsReady(steps: readonly HintStep[], onReady: (ready: HintStep[]) => void) {
  const startedAt = Date.now();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const poll = setInterval(() => {
    if (steps.filter((step) => resolveTarget(step)).length < MIN_STEPS) {
      if (Date.now() - startedAt > GIVE_UP_MS) clearInterval(poll);
      return;
    }
    clearInterval(poll);
    // Экран дорисовывается блоками: даём вёрстке осесть, потом считаем шаги.
    settleTimer = setTimeout(() => onReady(steps.filter((step) => resolveTarget(step))), SETTLE_MS);
  }, POLL_MS);
  return () => {
    clearInterval(poll);
    if (settleTimer) clearTimeout(settleTimer);
  };
}

/** Шаги подсказки раздела при первом заходе; `null`, пока нечего показывать. */
export function useSectionHint(section: HintSection): readonly HintStep[] | null {
  const [steps, setSteps] = useState<readonly HintStep[] | null>(null);
  useEffect(() => {
    if (settled.has(section)) return undefined;
    let cancelled = false;
    let stopWaiting = () => {};
    void (async () => {
      try {
        const [hints, facts] = await Promise.all([getSectionHints(), resumeFacts()]);
        if (cancelled) return;
        if (hints.shown.includes(section)) {
          settled.add(section);
          return;
        }
        const candidate = { ...facts, ...hints };
        stopWaiting = whenTargetsReady(pickHintSteps(section, candidate), (ready) => {
          if (cancelled) return;
          // Отметка ставится при показе: перезагрузка не вернёт подсказку.
          settled.add(section);
          void markSectionHintShown(section).catch(() => undefined);
          setSteps(ready);
        });
      } catch {
        // Сервер не ответил: подсказка не нужна настолько, чтобы мешать экрану.
      }
    })();
    return () => {
      cancelled = true;
      stopWaiting();
    };
  }, [section]);
  return steps;
}

/** Только для тестов: забыть, какие разделы уже решены. */
export function resetSettledHints(): void {
  settled.clear();
}
