import type { VacancyApplicationSnapshot } from '../../shared/vacancyApplication';
import type { RouteDeps } from './deps';
import { readVacancyFitTarget } from './vacancyFitContext';

/**
 * Сколько знаков описания хранит отклик. Задачи и требования обычно стоят после вводной о
 * компании: у Snowflake первые 1500 знаков — только вводная (возврат B635 30.11).
 */
export const APPLICATION_DESCRIPTION_LIMIT = 6000;
/** Прежний предел: снимок такой длины, скорее всего, обрезан. */
export const LEGACY_DESCRIPTION_LIMIT = 1500;

type Engine = RouteDeps['multiSourceEngine'];

function poolDescription(engine: Engine, clusterId: string): string {
  return (
    readVacancyFitTarget({ multiSourceEngine: engine }, clusterId)?.description.trim() ?? ''
  ).slice(0, APPLICATION_DESCRIPTION_LIMIT);
}

/**
 * B635: снимок вакансии в отклике дополняется описанием из пула на момент
 * отклика. Вопросы подготовки к интервью строятся по нему, даже когда
 * вакансия ушла из пула. Описание от клиента не перезаписывается.
 */
export function snapshotWithDescription(
  engine: Engine,
  clusterId: string | null,
  snapshot: VacancyApplicationSnapshot | undefined,
): VacancyApplicationSnapshot | undefined {
  if (!snapshot || !clusterId || snapshot.description?.trim()) return snapshot;
  const description = poolDescription(engine, clusterId);
  return description ? { ...snapshot, description } : snapshot;
}

/**
 * Догон: пустой снимок заполняется, а обрезанный прежним пределом — дописывается, если пул
 * держит тот же текст длиннее. Другой текст (письмо рекрутера, правка) остаётся как есть.
 */
export function snapshotWithFullerDescription(
  engine: Engine,
  clusterId: string | null,
  snapshot: VacancyApplicationSnapshot | undefined,
): VacancyApplicationSnapshot | undefined {
  const stored = snapshot?.description ?? '';
  if (!snapshot || !clusterId || stored.length !== LEGACY_DESCRIPTION_LIMIT) {
    return snapshotWithDescription(engine, clusterId, snapshot);
  }
  const description = poolDescription(engine, clusterId);
  return description.length > stored.length && description.startsWith(stored)
    ? { ...snapshot, description }
    : snapshot;
}
