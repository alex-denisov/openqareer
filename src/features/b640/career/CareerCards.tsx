import { useState } from 'react';
import { Icon, Link, useToast } from '../kit';
import { buildNodePath } from '../routes';
import { BlockSkeleton } from '../today/parts';
import { useLoad } from '../today/useLoad';
import { SECTION_CACHE_KEYS } from '../../shell/sectionCache';
import { loadSkillStrip } from './careerApi';
import { loadConditions } from './conditionsApi';
import { skillStripText } from './rolesModel';
import { conditionRows } from './conditionsModel';
import { conditionsPath } from './careerPaths';
import { skillCheckPath } from './skillCheckModel';

const STORAGE_KEY = 'openqareer.b640.career.skill-strip-hidden';
const SUMMARY_FIELDS = ['geo', 'salary', 'format'] as const;

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean): void {
  try {
    if (hidden) window.localStorage.setItem(STORAGE_KEY, '1');
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Хранилище закрыто: предложение скрыто до перезагрузки страницы.
  }
}

/** «Москва и удалённо · от 250 000 ₽ · гибрид»: заданные условия одной строкой. */
function ConditionsSummary() {
  const load = useLoad(loadConditions);
  if (load.state === 'loading') return <BlockSkeleton label="Загружаем условия" rows={1} />;
  if (load.state === 'error') return null;
  const parts = conditionRows(load.data.conditions)
    .filter((row) => SUMMARY_FIELDS.some((field) => field === row.field) && row.value !== null)
    .map((row) => row.value);
  return <p className="cr-sum">{parts.length > 0 ? parts.join(' · ') : 'Условия не заданы'}</p>;
}

/** v2 (К3): «Условия поиска» с переходом в «Релокацию» — отдельной вкладки у неё больше нет. */
export function ConditionsCard() {
  return (
    <section className="card cr-card" aria-labelledby="cond-title">
      <div className="cr-sec-h">
        <h2 id="cond-title">Условия поиска</h2>
        <Link className="btn is-quiet" to={conditionsPath()}>
          Изменить
        </Link>
      </div>
      <ConditionsSummary />
      <div className="cr-row-line">
        <div className="cr-grow">
          <b>Другой город или страна</b>
          <span className="cr-s">Где ваша роль нужна и как переехать</span>
        </div>
        <Link className="btn is-quiet" to={buildNodePath('c06')}>
          Релокация
        </Link>
      </div>
    </section>
  );
}

/** Место карточки навыков, пока она читается: страница под ней не прыгает (B792). */
export function SkillsCardPlace() {
  const [hidden] = useState(readHidden);
  if (hidden) return null;
  return (
    <section className="card cr-card sk-strip sk-place" aria-hidden="true">
      <div className="cr-sec-h">
        <h2>Проверка навыков</h2>
      </div>
      <p className="cr-sum">
        Вопросы по роли. Подтверждённые навыки работодатель увидит в вашем резюме.
      </p>
      <div className="cr-form-act">
        <span className="btn is-quiet">Проверить навыки</span>
      </div>
    </section>
  );
}

/** v2 (К3): «Проверка навыков · по желанию»; крестик скрывает предложение, «Отменить» возвращает. */
export function SkillsCard({ role }: { readonly role?: string }) {
  const [hidden, setHidden] = useState(readHidden);
  const toast = useToast();
  const strip = useLoad(loadSkillStrip, SECTION_CACHE_KEYS.careerSkills);
  if (hidden) return null;
  if (strip.state === 'loading') return <SkillsCardPlace />;
  const gap = strip.state === 'ready' && strip.data ? strip.data : null;
  const lead = gap && gap.gap > 0 ? `${skillStripText(gap.gap)}.` : 'Вопросы по роли.';

  const hide = () => {
    writeHidden(true);
    setHidden(true);
    toast.show({
      text: 'Предложение скрыто',
      undo: {
        label: 'Отменить',
        onUndo: () => {
          writeHidden(false);
          setHidden(false);
        },
      },
    });
  };

  return (
    <section className="card cr-card sk-strip" aria-labelledby="skill-title">
      <div className="cr-sec-h">
        <h2 id="skill-title">Проверка навыков</h2>
        <span className="cr-sec-r">
          <span>по желанию</span>
          <button
            className="icon-btn sk-x"
            type="button"
            aria-label="Скрыть предложение"
            onClick={hide}
          >
            <Icon name="close" />
          </button>
        </span>
      </div>
      <p className="cr-sum">{lead} Подтверждённые навыки работодатель увидит в вашем резюме.</p>
      <div className="cr-form-act">
        <Link className="btn is-quiet" to={skillCheckPath(gap?.role ?? role)}>
          Проверить навыки
        </Link>
      </div>
    </section>
  );
}
