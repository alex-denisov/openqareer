import type { HintSection } from '../../../../shared/sectionHints';

/** Состояние кандидата, по которому выбирается набор шагов. */
export interface HintCandidateState {
  /** В резюме есть хотя бы одно место работы. */
  readonly hasExperience: boolean;
  /** У резюме есть целевая роль. */
  readonly hasRole: boolean;
  readonly hasResponses: boolean;
  readonly interviewScheduled: boolean;
}

/** Шаг подсказки: что сделать → что кандидат получит. */
export interface HintStep {
  readonly key: string;
  /** Что сделать, в повелительном наклонении. */
  readonly title: string;
  /** Что кандидат получит. */
  readonly result: string;
  /** Селекторы цели по порядку; берётся первая видимая. */
  readonly targets: readonly string[];
}

const MAX_STEPS = 3;
const MAX_STEPS_BY_SECTION: Partial<Record<HintSection, number>> = { responses: 2 };

const nav = (path: string): readonly string[] => [
  `.bottomnav a[href="${path}"]`,
  `.rail a[href="${path}"]`,
];

const col = (index: number): readonly string[] => [
  `.page .col:nth-of-type(1) > :nth-child(${index})`,
  `.page > :nth-child(${index})`,
];

const TODAY = {
  experience: {
    key: 'today-experience',
    title: 'Добавьте опыт в профиль',
    result: 'Письма и подбор вакансий станут точнее.',
    targets: nav('/app/profile'),
  },
  role: {
    key: 'today-role',
    title: 'Выберите роль для поиска',
    result: 'Получите подборку вакансий с деньгами и совпадением.',
    targets: nav('/app/career'),
  },
  interview: {
    key: 'today-interview',
    title: 'Подготовьтесь к интервью',
    result: 'Получите вопросы и пробное интервью.',
    targets: nav('/app/responses'),
  },
  lead: {
    key: 'today-lead',
    title: 'Проверьте письмо и откликнитесь',
    result: 'Отклик уйдёт с готовым письмом и резюме.',
    targets: ['.lead', ...col(1)],
  },
  todo: {
    key: 'today-todo',
    title: 'Закройте дела из списка',
    result: 'У каждой строки готовое действие: откликнуться или открыть пост.',
    targets: col(2),
  },
  vacancy: {
    key: 'today-vacancy',
    title: 'Откройте новую вакансию',
    result: 'Увидите деньги и совпадение с профилем и откликнетесь из строки.',
    targets: col(3),
  },
} satisfies Record<string, HintStep>;

const PROFILE = {
  experience: {
    key: 'profile-experience',
    title: 'Добавьте место работы',
    result: 'Результаты и деньги попадут в резюме и письма.',
    targets: ['.psec > summary', '.psec'],
  },
  roles: {
    key: 'profile-roles',
    title: 'Проверьте роли и город',
    result: 'Вакансии подберутся под них, число видно сразу.',
    targets: ['.phead-city', '.phead-main', '.phead'],
  },
  place: {
    key: 'profile-place',
    title: 'Поправьте место работы',
    result: 'Нажмите «Изменить»: результаты и деньги попадут в резюме и письма.',
    targets: ['.job', '.psec'],
  },
  linkedin: {
    key: 'profile-linkedin',
    title: 'Подключите LinkedIn',
    result: 'Опыт добавится оттуда, и вы увидите, что в профиле LinkedIn поправить.',
    targets: ['a[href="/app/profile/sources"]'],
  },
} satisfies Record<string, HintStep>;

const CAREER = {
  pickRole: {
    key: 'career-pick-role',
    title: 'Выберите роль для поиска',
    result: 'Получите подборку вакансий с деньгами и совпадением.',
    targets: ['.role-strip', '.page > :nth-child(1)'],
  },
  vacancies: {
    key: 'career-vacancies',
    title: 'Откройте вакансии по роли',
    result: 'Получите подборку с деньгами и процентом совпадения.',
    targets: ['.role-strip', '.page > :nth-child(1)'],
  },
  money: {
    key: 'career-money',
    title: 'Сравните деньги по ролям',
    result: 'Нажмите «Вакансии» у роли и увидите, что на неё есть сейчас.',
    targets: ['.c9-near', '.page table'],
  },
  skills: {
    key: 'career-skills',
    title: 'Пройдите проверку навыков',
    result: 'Подтверждённые навыки работодатель увидит в вашем резюме.',
    targets: ['.sk-strip', '.gap-strip'],
  },
} satisfies Record<string, HintStep>;

const VACANCIES = {
  filters: {
    key: 'vacancies-filters',
    title: 'Задайте город, формат и деньги',
    result: 'В подборке останутся вакансии, куда вы готовы идти.',
    targets: ['.vt-fbar', '.vt-mfilter'],
  },
  fit: {
    key: 'vacancies-fit',
    title: 'Нажмите на процент',
    result: 'Увидите, что совпало с вашим опытом и чего не хватает.',
    targets: ['.vt-row .vt-fitc', '.vt-row'],
  },
  apply: {
    key: 'vacancies-apply',
    title: 'Откликнитесь из строки',
    result: 'Письмо и резюме соберутся под вакансию, отклик появится в «Откликах».',
    targets: ['.vt-row:nth-of-type(2) .vt-role', '.vt-row .vt-role', '.vt-row'],
  },
} satisfies Record<string, HintStep>;

const RESPONSES = {
  first: {
    key: 'responses-first',
    title: 'Откликнитесь на вакансию',
    result: 'Отклик появится здесь со статусом, и вы увидите ответ работодателя.',
    targets: nav('/app/vacancies'),
  },
  follow: {
    key: 'responses-follow',
    title: 'Возвращайтесь сюда за ответами',
    result: 'Статус каждого отклика обновится в его строке.',
    targets: ['.ot-head', '.ot-wrap'],
  },
  send: {
    key: 'responses-send',
    title: 'Проверьте письмо и отправьте',
    result: 'Отклик уйдёт работодателю, а статус обновится в строке.',
    targets: ['.ot-row.is-next', '.ot-row'],
  },
  interview: {
    key: 'responses-interview',
    title: 'Позвали на интервью? Откройте подготовку',
    result: 'Получите вопросы и пробное интервью.',
    targets: ['.ot-head .chips', '.ot-head'],
  },
} satisfies Record<string, HintStep>;

function today(state: HintCandidateState): readonly HintStep[] {
  if (state.interviewScheduled) return [TODAY.interview, TODAY.lead, TODAY.todo];
  if (!state.hasExperience) return [TODAY.experience, TODAY.lead, TODAY.todo];
  if (!state.hasRole) return [TODAY.role, TODAY.lead, TODAY.todo];
  return [TODAY.lead, TODAY.todo, TODAY.vacancy];
}

function profile(state: HintCandidateState): readonly HintStep[] {
  if (!state.hasExperience) return [PROFILE.experience, PROFILE.roles, PROFILE.linkedin];
  return [PROFILE.roles, PROFILE.place, PROFILE.linkedin];
}

function career(state: HintCandidateState): readonly HintStep[] {
  if (!state.hasRole) return [CAREER.pickRole, CAREER.money];
  return [CAREER.vacancies, CAREER.money, CAREER.skills];
}

function responses(state: HintCandidateState): readonly HintStep[] {
  if (state.interviewScheduled) return [RESPONSES.send, RESPONSES.interview];
  if (!state.hasResponses) return [RESPONSES.first, RESPONSES.follow];
  return [RESPONSES.send, RESPONSES.interview];
}

const PICKERS: Record<HintSection, (state: HintCandidateState) => readonly HintStep[]> = {
  today,
  profile,
  career,
  vacancies: () => [VACANCIES.filters, VACANCIES.fit, VACANCIES.apply],
  responses,
};

/** 2–3 шага раздела по состоянию кандидата; порядок — как показывать. */
export function pickHintSteps(
  section: HintSection,
  state: HintCandidateState,
): readonly HintStep[] {
  const limit = MAX_STEPS_BY_SECTION[section] ?? MAX_STEPS;
  return PICKERS[section](state).slice(0, limit);
}
