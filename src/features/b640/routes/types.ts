/** Каталог раздела в `src/features/b640/<раздел>/`. */
export const B640_SECTIONS = [
  'today',
  'profile',
  'footprint',
  'career',
  'vacancies',
  'companies',
  'platforms',
  'responses',
  'apply',
  'offers',
  'interview',
  'consultant',
  'account',
  'diary',
  'adaptation',
] as const;
export type B640Section = (typeof B640_SECTIONS)[number];

/** Пункт навигации, который подсвечен на экране узла. */
export type B640Nav =
  | 'today'
  | 'profile'
  | 'career'
  | 'vacancies'
  | 'responses'
  | 'diary'
  | 'settings'
  | 'tariffs'
  | 'bell';

/** Шаблон страницы из макета (`data-template`). */
export type B640Template = 'desk' | 'list' | 'object' | 'focus' | 'settings';

export type B640TabSetId = 'profile' | 'career' | 'vacancies' | 'responses' | 'diary' | 'account';

export interface B640Node {
  /** Код узла на карте: `s03`, `o01c`. */
  readonly code: string;
  /** Имя файла макета без расширения. */
  readonly slug: string;
  readonly section: B640Section;
  readonly nav: B640Nav | null;
  /** Адрес; `:имя` — параметр. */
  readonly path: string;
  /** Заголовок в верхней полосе. */
  readonly title: string;
  readonly template: B640Template;
  /** Узел уровнем выше: из цепочки строится путь и «Назад». */
  readonly parent?: string;
  /** Подпись звена пути, если она не совпадает с заголовком. */
  readonly crumb?: string;
  /** Вкладки раздела над страницей. */
  readonly tabs?: B640TabSetId;
  /** Какая вкладка подсвечена, если не своя: узел живёт внутри чужой вкладки. */
  readonly tabOf?: string;
}

export type NodeRow = readonly [
  code: string,
  slug: string,
  section: B640Section,
  nav: B640Nav | null,
  path: string,
  title: string,
  template: B640Template,
  extra?: { parent?: string; crumb?: string; tabs?: B640TabSetId; tabOf?: string },
];

export interface B640Tab {
  readonly label: string;
  /** Подпись на 390, если полная не помещается: начало полной («Компании» у «Компании и люди»). */
  readonly shortLabel?: string;
  readonly code: string;
  /** Параметры адреса, если вкладка ведёт на узел с параметром. */
  readonly params?: Readonly<Record<string, string>>;
}

export interface B640TabSet {
  /** Подпись навигации для чтения с экрана. */
  readonly label: string;
  readonly tabs: readonly B640Tab[];
  /** Дополнительные классы строки вкладок из макета. */
  readonly className?: string;
  /** На 390 вкладки заменяет экран-список: «Назад» ведёт на него. */
  readonly mobileHub?: string;
}
