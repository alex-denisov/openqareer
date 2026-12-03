import { useCallback, useState } from 'react';
import {
  applySafeCleanup,
  decideProposals,
  getCleanupReport,
  getProposals,
  refreshProposals,
  type CleanupItem,
  type CleanupKind,
  type Proposal,
  type ProposalKind,
  type ProposalPage,
} from './companiesApi';
import { Btn, ErrorLine } from './cardControls';
import { useCardAction } from './useCardAction';

/**
 * B817 stage 3: name clean-up. The report only reads; «Применить безопасные» writes
 * after an explicit tick. Proposals (several names, duplicates, groups) are decided in batches.
 */
const KIND_LABEL: Readonly<Record<CleanupKind, string>> = {
  safe: 'Лишние знаки, кавычки, «Careers»',
  slug_agree: 'Вместо названия адрес; вакансии называют компанию одинаково',
  slug_single: 'Вместо названия адрес; одна вакансия',
  slug_conflict: 'Вместо названия адрес; вакансии называют по-разному',
  slug_cased:
    'Вместо названия адрес; вакансии пишут строчными, предложено с заглавных (решаете вы)',
  held: 'Спорный хвост или кавычка: само не применится, уйдёт в предложения',
  short: 'После очистки название очень короткое: само не применится, уйдёт в предложения',
  collision: 'После очистки совпадёт с другой компанией: само не применится, уйдёт в предложения',
};
const PROPOSAL_LABEL: Readonly<Record<ProposalKind, string>> = {
  rename: 'Названия',
  legal: 'Без «Inc», «AG», «ООО»',
  merge: 'Возможные дубли',
  group: 'Группы',
};

function ReportRow({ item }: { item: CleanupItem }) {
  return (
    <li>
      <span className="admin-note">{KIND_LABEL[item.kind]}</span>
      <br />
      <code>{item.before}</code> → <strong>{item.after}</strong>
      {item.alternatives.length > 0 ? (
        <span className="admin-note"> Ещё встречается: {item.alternatives.join(', ')}</span>
      ) : null}
    </li>
  );
}

interface ReportState {
  readonly items: readonly CleanupItem[];
  readonly nextKey: string | null;
  readonly scanned: number;
  readonly started: boolean;
}
const EMPTY_REPORT: ReportState = { items: [], nextKey: null, scanned: 0, started: false };

type Counts = Readonly<Record<CleanupKind, number>>;
interface Totals {
  readonly scanned: number;
  readonly counts: Counts;
  readonly done: boolean;
}
const ZERO_COUNTS: Counts = {
  safe: 0,
  slug_agree: 0,
  slug_single: 0,
  slug_conflict: 0,
  slug_cased: 0,
  held: 0,
  short: 0,
  collision: 0,
};
const addCounts = (a: Counts, b: Counts): Counts =>
  Object.fromEntries(
    (Object.keys(ZERO_COUNTS) as CleanupKind[]).map((k) => [k, a[k] + (b[k] ?? 0)]),
  ) as Counts;

function TotalsLine({ totals }: { totals: Totals }) {
  const parts = (Object.keys(KIND_LABEL) as CleanupKind[]).map(
    (k) => `${KIND_LABEL[k]}: ${totals.counts[k]}`,
  );
  return (
    <p className="admin-note" role="status">
      {totals.done ? 'Весь справочник просмотрен' : 'Считаю'}, компаний просмотрено:{' '}
      {totals.scanned}. {parts.join('; ')}.
    </p>
  );
}

async function applyAllSafe(): Promise<string> {
  let cursor = '';
  let total = 0;
  let failed = 0;
  for (;;) {
    const step = await applySafeCleanup(cursor);
    total += step.applied;
    failed += step.failed;
    if (step.nextKey === null) break;
    cursor = step.nextKey;
  }
  return `Исправлено названий: ${total}${failed > 0 ? `, не удалось: ${failed}` : ''}.`;
}

function useReport() {
  const [state, setState] = useState<ReportState>(EMPTY_REPORT);
  const [applied, setApplied] = useState<string | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const action = useCardAction(() => undefined);
  const load = (from: string, replace: boolean) =>
    action.run(async () => {
      const page = await getCleanupReport(from);
      setState((old) => ({
        items: replace ? page.items : [...old.items, ...page.items],
        nextKey: page.nextKey,
        scanned: replace ? page.scanned : old.scanned + page.scanned,
        started: true,
      }));
    });
  const apply = () => action.run(async () => setApplied(await applyAllSafe()));
  const count = () =>
    action.run(async () => {
      setTotals({ scanned: 0, counts: ZERO_COUNTS, done: false });
      let cursor = '';
      for (;;) {
        const page = await getCleanupReport(cursor, true);
        setTotals((old) => ({
          scanned: (old?.scanned ?? 0) + page.scanned,
          counts: addCounts(old?.counts ?? ZERO_COUNTS, page.counts),
          done: page.nextKey === null,
        }));
        if (page.nextKey === null) return;
        cursor = page.nextKey;
      }
    });
  return { state, applied, totals, load, apply, count, ...action };
}

function ReportList({ state }: { state: ReportState }) {
  return (
    <>
      <p className="admin-note">
        Просмотрено компаний: {state.scanned}. Найдено: {state.items.length}.
      </p>
      <ul className="admin-companies-samples" aria-label="Что изменится">
        {state.items.map((item) => (
          <ReportRow key={item.companyKey} item={item} />
        ))}
      </ul>
    </>
  );
}

function ApplyBlock({ report }: { report: ReturnType<typeof useReport> }) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <>
      <label className="admin-companies-field">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />{' '}
        <span>Я просмотрел отчёт и хочу применить безопасные исправления</span>
      </label>
      <Btn
        primary
        label="Применить безопасные"
        disabled={!confirmed || report.busy}
        onClick={() => void report.apply().then(() => setConfirmed(false))}
      />
      {report.applied ? <p role="status">{report.applied}</p> : null}
    </>
  );
}

function Report() {
  const report = useReport();
  const { state } = report;
  return (
    <div>
      <p className="admin-note">Отчёт только показывает, что изменится. Записей он не делает.</p>
      <div className="admin-companies-actions">
        <Btn
          label="Показать, что изменится"
          disabled={report.busy}
          onClick={() => report.load('', true)}
        />
        <Btn
          label="Посчитать по всему справочнику"
          disabled={report.busy}
          onClick={() => void report.count()}
        />
      </div>
      {report.totals ? <TotalsLine totals={report.totals} /> : null}
      <ErrorLine text={report.error} />
      {state.started ? (
        <>
          <ReportList state={state} />
          {state.nextKey !== null ? (
            <Btn
              label="Искать дальше"
              disabled={report.busy}
              onClick={() => report.load(state.nextKey ?? '', false)}
            />
          ) : (
            <p className="admin-note">Справочник просмотрен до конца.</p>
          )}
          <ApplyBlock report={report} />
        </>
      ) : null}
    </div>
  );
}

function groupChildren(item: Proposal): string {
  const children = (item.detail.children as string[] | undefined) ?? [];
  return children.length > 0
    ? `. Отдельные компании встанут под группу: ${children.join(', ')}`
    : '';
}

const PROPOSAL_NOTE: Readonly<Record<string, string>> = {
  lowercase: 'в вакансиях название строчными',
  tail: 'отрезано последнее слово',
  quotes: 'убрана кавычка без пары',
  short: 'очень короткое название',
  same_name: 'совпадёт с другой компанией',
};

function ProposalRow(props: { item: Proposal; checked: boolean; onToggle: () => void }) {
  const { item } = props;
  const text =
    item.kind === 'merge'
      ? `«${item.before}» войдёт в «${item.after}»`
      : item.kind === 'group'
        ? `«${item.before}» станет группой «${item.after}», подразделения: ${(
            (item.detail.divisions as string[] | undefined) ?? []
          ).join(', ')}${groupChildren(item)}`
        : `«${item.before}» → «${item.after}»`;
  const alternatives = (item.detail.alternatives as string[] | undefined) ?? [];
  const note = PROPOSAL_NOTE[String(item.detail.note ?? '')];
  return (
    <li>
      <label>
        <input type="checkbox" checked={props.checked} onChange={props.onToggle} /> {text}
      </label>
      {note ? <span className="admin-note"> Почему в предложениях: {note}.</span> : null}
      {alternatives.length > 0 ? (
        <span className="admin-note"> Ещё встречается: {alternatives.join(', ')}</span>
      ) : null}
    </li>
  );
}

async function findAll(): Promise<number> {
  let cursor = '';
  let added = 0;
  for (;;) {
    const step = await refreshProposals(cursor);
    added += step.added;
    if (step.nextKey === null) return added;
    cursor = step.nextKey;
  }
}

function useProposals() {
  const [kind, setKind] = useState<ProposalKind | undefined>(undefined);
  const [page, setPage] = useState<ProposalPage | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const action = useCardAction(() => undefined);
  const load = useCallback(async (next: ProposalKind | undefined) => {
    setKind(next);
    setPage(await getProposals(next));
    setPicked(new Set());
  }, []);
  const find = () =>
    action.run(async () => {
      setNote(`Новых предложений: ${await findAll()}.`);
      await load(kind);
    });
  const decide = (decision: 'accept' | 'reject') =>
    action.run(async () => {
      const { results } = await decideProposals([...picked], decision);
      const bad = results.filter((r) => r.outcome === 'failed' || r.outcome === 'stale');
      setNote(
        bad.length > 0
          ? `Не вышло: ${bad.length}. ${bad[0]?.message ?? ''}`
          : `Готово: ${results.length}.`,
      );
      await load(kind);
    });
  const toggle = (id: number) =>
    setPicked((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { kind, page, picked, note, load, find, decide, toggle, setPicked, ...action };
}

function ProposalActions({ p }: { p: ReturnType<typeof useProposals> }) {
  const { page, busy, picked } = p;
  if (!page) return null;
  return (
    <>
      <ul className="admin-companies-samples" aria-label="Предложения">
        {page.items.map((item) => (
          <ProposalRow
            key={item.id}
            item={item}
            checked={picked.has(item.id)}
            onToggle={() => p.toggle(item.id)}
          />
        ))}
      </ul>
      {page.items.length === 0 ? <p className="admin-note">Предложений нет.</p> : null}
      <div className="admin-companies-actions">
        <Btn
          label="Выбрать все на странице"
          disabled={busy}
          onClick={() => p.setPicked(new Set(page.items.map((i) => i.id)))}
        />
        <Btn
          primary
          label="Принять выбранные"
          disabled={picked.size === 0 || busy}
          onClick={() => void p.decide('accept')}
        />
        <Btn
          label="Отклонить выбранные"
          disabled={picked.size === 0 || busy}
          onClick={() => void p.decide('reject')}
        />
      </div>
    </>
  );
}

function Proposals() {
  const p = useProposals();
  return (
    <div>
      <div className="admin-companies-actions">
        <Btn label="Найти предложения" disabled={p.busy} onClick={() => void p.find()} />
        <Btn
          label="Показать список"
          disabled={p.busy}
          onClick={() => void p.run(() => p.load(p.kind))}
        />
        {(['rename', 'legal', 'merge', 'group'] as const).map((k) => (
          <Btn
            key={k}
            label={`${PROPOSAL_LABEL[k]}${p.page ? ` (${p.page.counts[k]})` : ''}`}
            disabled={p.busy}
            onClick={() => void p.run(() => p.load(k))}
          />
        ))}
      </div>
      <ErrorLine text={p.error} />
      {p.note ? <p role="status">{p.note}</p> : null}
      <ProposalActions p={p} />
    </div>
  );
}

export function CompanyCleanupPanel() {
  return (
    <details className="admin-companies-more" open>
      <summary>Автоочистка названий и дубли</summary>
      <section aria-label="Автоочистка названий">
        <h3>Что изменится в названиях</h3>
        <Report />
        <h3>Предложения на решение</h3>
        <Proposals />
      </section>
    </details>
  );
}
