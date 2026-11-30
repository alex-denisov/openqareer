/**
 * B809: паспорт, реквизиты, ИНН, СНИЛС и адрес регистрации не нужны карьерному
 * профилю. Строка с такими данными убирается из документа до разбора, до модели
 * и до записи. Один модуль на браузер и сервер.
 */

export type PdnKind =
  | 'passport'
  | 'bank_account'
  | 'card'
  | 'iban'
  | 'bik'
  | 'inn'
  | 'company_requisite'
  | 'snils'
  | 'address';

export type PdnCounts = Partial<Record<PdnKind, number>>;

export interface PdnRedaction {
  readonly text: string;
  readonly counts: PdnCounts;
}

const NOT_LETTER_BEFORE = '(?<![\\p{L}])';
const word = (source: string) => new RegExp(`${NOT_LETTER_BEFORE}(?:${source})(?![\\p{L}])`, 'iu');
const labelled = (label: string, value: string) =>
  new RegExp(`${NOT_LETTER_BEFORE}(?:${label})(?![\\p{L}])${value}`, 'iu');

const ADDRESS_LABEL =
  'адрес\\s+(?:(?:постоянной|временной)\\s+)?(?:регистрации|прописки|по\\s+прописке|по\\s+паспорту)|место\\s+(?:регистрации|рождения)|прописка|зарегистрирован\\p{L}{0,3}|прописан\\p{L}{0,3}|registration\\s+address|place\\s+of\\s+birth';

const ADDRESS_SIGN =
  /(?<![\p{L}])(?:ул\.?|улица|г\.|гор\.|город|д\.|дом|кв\.?|обл\.?|область|р-н|пос\.|проспект|пр-т|пер\.)(?![\p{L}])|(?<!\d)\d{6}(?!\d)/iu;

const PASSPORT_LABEL =
  '(?:загран)?паспорт\\p{L}{0,3}|пасп\\.|passport(?!\\.js)|документ,?\\s+удостоверяющий\\s+личность';
const PASSPORT_NUMBER =
  '(?:\\d{2} ?\\d{2}[ №/.-]{0,5}\\d{6}(?!\\d)|\\d{2} \\d{7}(?!\\d)|(?:серия|номер|№|no\\.?|number)[ :№.-]{0,5}\\d(?: ?\\d){3,})';

const LINE_RULES: ReadonlyArray<readonly [PdnKind, RegExp]> = [
  ['passport', labelled(PASSPORT_LABEL, `[^\\n]{0,60}?(?<!\\d)${PASSPORT_NUMBER}`)],
  [
    'passport',
    labelled(
      'серия',
      '(?:\\s?:\\s?\\d{2} ?\\d{2}(?!\\d)|\\s\\d{2} ?\\d{2}(?=\\s{0,3}(?:номер|№|\\d{6})))',
    ),
  ],
  ['passport', /(?<!\d)\d{2} \d{2} (?:№ ?)?\d{6}(?!\d)/u],
  ['passport', labelled('код\\s+подразделения', '[^\\n\\d]{0,5}\\d{3}[- ]?\\d{3}')],
  [
    'passport',
    labelled(
      '(?:кем\\s+)?выдан\\p{L}?',
      '[^\\n]{0,120}?(?:уфмс|овд|увд|мвд|паспортн|отделени\\p{L}{1,3} милиции)',
    ),
  ],
  ['bank_account', /(?<![\d.-])(?:40|42|45|47|30)(?:[ .-]?\d){18}(?![\d.-])/u],
  [
    'bank_account',
    new RegExp(
      `${NOT_LETTER_BEFORE}(?:р\\s?/\\s?с|к\\s?/\\s?с|л\\s?/\\s?с|(?:расч[её]тный|корр?(?:еспондентский|\\.)?|лицевой)\\s?сч[её]т\\p{L}{0,3}|номер\\s+сч[её]та)[^\\n\\d]{0,40}(?:\\d[ .-]?){15,}`,
      'iu',
    ),
  ],
  ['bik', labelled('бик|bik', '[^\\n\\d]{0,40}\\d(?:[ -]?\\d){8}(?!\\d)')],
  ['inn', labelled('инн|inn', '[^\\n\\d]{0,40}\\d(?: ?\\d){9}(?:(?: ?\\d){2})?(?!\\d)')],
  ['company_requisite', labelled('кпп', '[^\\n\\d]{0,30}\\d{9}(?!\\d)')],
  ['company_requisite', labelled('огрн(?:ип)?', '[^\\n\\d]{0,30}\\d{13}(?:\\d{2})?(?!\\d)')],
  ['snils', /(?<!\d)\d{3}[ .-]\d{3}[ .-]\d{3}[ -]\d{2}(?!\d)/u],
  ['snils', labelled('снилс|snils', '[^\\n\\d]{0,30}(?:\\d[ .-]?){10}\\d')],
  [
    'address',
    labelled(
      ADDRESS_LABEL,
      `(?: по адресу)? ?[:—-] ?[^\\n]{0,80}?(?:${ADDRESS_SIGN.source}|,[^\\n]{0,60}\\d)`,
    ),
  ],
  ['address', labelled(ADDRESS_LABEL, `[^\\n:]{0,40}?(?:${ADDRESS_SIGN.source})`)],
  ['address', labelled('(?:зарегистрирован\\p{L}?|прописан\\p{L}?)\\s+по\\s+адресу', '')],
  [
    'address',
    labelled('адрес\\s+(?:фактического\\s+)?проживания', '[^\\n]{0,120}?(?:\\d|ул\\.|улица)'),
  ],
  // Почтовый адрес с домом и квартирой, где бы он ни стоял.
  [
    'address',
    /(?<![\p{L}])(?:ул\.?|улица|пр-т|проспект|пер\.|переулок|ш\.|бульвар|б-р|наб\.) [^\n]{0,80}?(?<![\p{L}])(?:д\.?|дом) ?\d{1,4}[^\n]{0,40}?(?<![\p{L}])(?:кв\.?|квартира) ?\d/iu,
  ],
  ['address', /(?<![\p{L}])(?:ул\.?|улица) [^\n,]{2,60}, ?\d{1,4}-\d{1,4}(?!\d)/iu],
];

/** Подпись без значения: значение стоит строкой ниже (таблица, форма). */
const BARE_LABELS: ReadonlyArray<readonly [PdnKind, RegExp]> = [
  [
    'passport',
    /^(?:паспортные данные|паспорт(?: рф| гражданина[^:]{0,40})?|серия(?: и номер)?(?: паспорта)?|кем выдан|код подразделения|документ,? удостоверяющий личность|passport(?: (?:no\.?|number))?) ?:?$/iu,
  ],
  [
    'bank_account',
    /^(?:р ?\/ ?с|к ?\/ ?с|(?:расч[её]тный|корреспондентский|лицевой) сч[её]т|номер сч[её]та|номер карты) ?:?$/iu,
  ],
  ['bik', /^бик(?: банка)?(?: получателя)? ?:?$/iu],
  ['inn', /^инн(?: банка| получателя| физического лица)? ?:?$/iu],
  ['company_requisite', /^(?:кпп|огрн(?:ип)?) ?:?$/iu],
  ['snils', /^снилс ?:?$/iu],
  ['address', new RegExp(`^(?:${ADDRESS_LABEL})(?: по адресу)? ?:?$`, 'iu')],
];

const SECTION_LINE =
  /^(?:опыт|навыки|ключевые навыки|образование|о себе|обо мне|контакты|языки|достижения|experience|skills|education|summary)(?![\p{L}])/iu;

/** Внутри паспортного блока строки без собственных примет тоже паспортные. */
const PASSPORT_BLOCK_LINE =
  /^(?:(?!(?:19|20)\d\d ?- ?(?:19|20)\d\d)[\d №./-]{4,}|(?:серия|номер|выдан|кем выдан|дата (?:выдачи|рождения)|код подразделения)(?![\p{L}]).{0,200})$/iu;

const PASSPORT_WORD = word('паспортные данные|паспорт');

const CARD =
  /(?<![\d.-])(?:\d{4}([ .-])\d{4}\1\d{4}\1\d{1,7}|3\d{3}[ .-]\d{6}[ .-]\d{5}|[2-6]\d{12,18})(?![\d.-])/gu;
const IBAN =
  /(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,3})?(?![A-Z0-9])/gu;
const URL_PART = /https?:\/\/\S+|(?:www\.|linkedin\.com\/)\S+/giu;
const YEAR = /^(?:19|20)\d{2}$/u;

function passesLuhn(digits: string): boolean {
  const sum = [...digits].reverse().reduce((total, char, index) => {
    const value = Number(char) * (index % 2 === 0 ? 1 : 2);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

function hasCard(line: string): boolean {
  return [...line.matchAll(CARD)].some(([match]) => {
    const groups = match.split(/[ .-]/u);
    if (groups.length > 1 && groups.every((group) => YEAR.test(group))) return false;
    const digits = groups.join('');
    return digits.length >= 13 && digits.length <= 19 && passesLuhn(digits);
  });
}

function hasIban(line: string): boolean {
  return [...line.matchAll(IBAN)].some(([match]) => {
    const compact = match.replace(/[ -]/gu, '');
    if (compact.length < 15) return false;
    const digits = [...compact.slice(4), ...compact.slice(0, 4)]
      .map((char) => String(Number.parseInt(char, 36)))
      .join('');
    return BigInt(digits) % 97n === 1n;
  });
}

function kindsOf(line: string): PdnKind[] {
  const plain = line.replace(URL_PART, ' ');
  const found = LINE_RULES.filter(([, rule]) => rule.test(plain)).map(([kind]) => kind);
  if (hasCard(plain) && !found.includes('bank_account')) found.push('card');
  if (hasIban(plain)) found.push('iban');
  return [...new Set(found)];
}

function bareLabelOf(line: string): PdnKind | undefined {
  return BARE_LABELS.find(([, rule]) => rule.test(line))?.[0];
}

/** Стоит ли эта строка значением подписи, оставшейся выше. */
function isValueLine(kind: PdnKind, line: string, afterBareLabel: boolean): boolean {
  if (SECTION_LINE.test(line) || bareLabelOf(line)) return false;
  if (kind === 'address') return afterBareLabel || ADDRESS_SIGN.test(line);
  if (kind === 'passport')
    return PASSPORT_BLOCK_LINE.test(line) || /(?:уфмс|овд|увд|мвд)/iu.test(line);
  return /^[\d №.:/-]+$/u.test(line) && /\d{5}/u.test(line);
}

/** Копия строки для проверки: одни пробелы и одно тире вместо всех их разновидностей. */
function probeOf(line: string): string {
  return line
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/[‐-―−]/gu, '-')
    .trim();
}

/** Длинные строки проверяются кусками: время проверки растёт линейно. */
const CHUNK = 400;

function chunksOf(line: string): string[] {
  if (line.length <= CHUNK) return [line];
  const cut = line.lastIndexOf(' ', CHUNK);
  const end = cut > CHUNK / 2 ? cut + 1 : CHUNK;
  return [line.slice(0, end), ...chunksOf(line.slice(end))];
}

interface Pending {
  readonly kind: PdnKind;
  readonly bare: boolean;
}

interface ScanState {
  readonly kept: string[];
  readonly counts: PdnCounts;
  /** Подпись или блок, значения которых ещё идут. */
  readonly pending?: Pending;
}

function counted(counts: PdnCounts, kinds: readonly PdnKind[]): PdnCounts {
  return kinds.reduce<PdnCounts>(
    (total, kind) => ({ ...total, [kind]: (total[kind] ?? 0) + 1 }),
    counts,
  );
}

/** Блок продолжается только у паспорта и адреса: у них значение занимает несколько строк. */
function continued(kind: PdnKind): Pending | undefined {
  return kind === 'passport' || kind === 'address' ? { kind, bare: false } : undefined;
}

// `kept` принадлежит одному вызову `redactPdn`: копирование на каждой строке было бы квадратичным.
function scanChunk(state: ScanState, raw: string): ScanState {
  const line = probeOf(raw);
  // Пустая строка между подписью и значением подпись не отменяет.
  if (!line) {
    state.kept.push(raw);
    return state;
  }
  const bare = bareLabelOf(line);
  if (bare) {
    return { ...state, counts: counted(state.counts, [bare]), pending: { kind: bare, bare: true } };
  }
  const kinds = kindsOf(line);
  if (kinds.length > 0) {
    const block = kinds.includes('passport') || PASSPORT_WORD.test(line) ? 'passport' : kinds[0]!;
    return { ...state, counts: counted(state.counts, kinds), pending: continued(block) };
  }
  const { pending } = state;
  if (pending && isValueLine(pending.kind, line, pending.bare)) {
    return {
      ...state,
      counts: counted(state.counts, [pending.kind]),
      pending: continued(pending.kind),
    };
  }
  state.kept.push(raw);
  return { kept: state.kept, counts: state.counts };
}

function scanLine(state: ScanState, rawLine: string): ScanState {
  if (rawLine.length <= CHUNK) return scanChunk(state, rawLine);
  const inner = chunksOf(rawLine).reduce<ScanState>(scanChunk, { ...state, kept: [] });
  if (inner.kept.length > 0) state.kept.push(inner.kept.join(''));
  return { ...inner, kept: state.kept };
}

export function redactPdn(text: string): PdnRedaction {
  const result = text.split('\n').reduce<ScanState>(scanLine, { kept: [], counts: {} });
  return { text: result.kept.join('\n'), counts: result.counts };
}

export function pdnTotal(counts: PdnCounts): number {
  return Object.values(counts).reduce((total, count) => total + count, 0);
}

export function containsPdn(value: string): boolean {
  return pdnTotal(redactPdn(value).counts) > 0;
}

/** Новый объект той же формы без ПДн; строка списка, ставшая пустой, из списка уходит. */
export function scrubPdnDeep<Value>(value: Value): Value {
  if (typeof value === 'string') return redactPdn(value).text as Value;
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown) => {
      const clean = scrubPdnDeep(item);
      return clean === '' && item !== '' ? [] : [clean];
    }) as Value;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, scrubPdnDeep(item)]),
    ) as Value;
  }
  return value;
}
