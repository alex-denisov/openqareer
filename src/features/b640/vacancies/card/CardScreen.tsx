import { useEffect, useState, type ReactNode } from 'react';
import { vacancySourceLabel } from '../../../../../shared/vacancySourceLabel';
import { Link, StatusLine } from '../../kit';
import { buildNodePath } from '../../routes';
import { useScreenChrome } from '../../shell/ShellContext';
import { acquaintancesOf, friendOf, pathLine, writeLabel } from './acquaintances';
import { AcquaintBlock } from './AcquaintBlock';
import { ActBar } from './ActBar';
import { rememberClusters } from '../../shell/vacancyNames';
import { companyNodePath } from '../companyPath';
import './card.css';
import { CompanyBlock } from './CompanyBlock';
import { ComposeView } from './ComposeView';
import { fitBlockState } from './fitRows';
import { countryRiskText } from './countryRisk';
import { FitBlock } from './FitBlock';
import { Head } from './Head';
import { LetterBlock } from './LetterBlock';
import { MoneyBlock } from './MoneyBlock';
import { QuotaLine } from './QuotaLine';
import { ReqsBox } from './ReqsBox';
import { RiskLine } from './RiskLine';
import { StepTabs } from './StepTabs';
import { useCardData, type CardData } from './useCardData';
import { useSave } from './useSave';
import { useVacancyFit, type VacancyFitState } from './useVacancyFit';
import { VacancyText, type TextShape } from './VacancyText';
import { appliedOn } from '../vacancyLinks';
import { WaysBlock } from './WaysBlock';
import { applyWays, sourceLinkOf, type ApplyWay, type ComposeAction } from './waysModel';

type LoadedItem = NonNullable<CardData['item']>;

function waysFor(item: LoadedItem, data: CardData): readonly ApplyWay[] {
  const rows = data.people?.items;
  const friend = rows ? friendOf(rows) : undefined;
  const questions = data.questionnaire?.state === 'ready' ? data.questionnaire.questions.length : 0;
  return applyWays({
    sources: item.cluster.sources,
    primaryUrl: item.cluster.primaryUrl,
    company: item.cluster.canonicalCompany ?? '',
    ...(friend
      ? {
          friend: {
            name: friend.name ?? '',
            sub: pathLine(friend),
            label: writeLabel(friend.name),
            message: friend.message,
          },
        }
      : {}),
    ...(questions > 0 ? { questionCount: questions } : {}),
  });
}

interface RightColumnProps {
  readonly vacancyId: string;
  readonly item: LoadedItem;
  readonly data: CardData;
  readonly ways: readonly ApplyWay[];
  /** `null` — у вакансии нет компании: ссылки на её карточку нет. */
  readonly companyPath: string | null;
}

/** Правая колонка: Деньги → О компании → Знакомые → Письмо и резюме. */
function RightColumn({ vacancyId, item, data, ways, companyPath }: RightColumnProps) {
  const acquaintances = acquaintancesOf(data.people?.items);
  return (
    <div className="col">
      <MoneyBlock
        item={item}
        rates={data.rates}
        campaign={data.campaign}
        expectation={data.expectation}
      />
      <CompanyBlock
        item={item}
        recruiter={data.recruiter}
        vacancyId={vacancyId}
        companyPath={companyPath}
        industry={data.company?.company.industry}
        location={data.company?.company.location}
        vacancyCount={data.company?.company.vacancyCount}
        sources={data.company?.company.sources}
        acquaintCount={acquaintances.length}
      />
      <AcquaintBlock people={acquaintances} />
      <LetterBlock
        vacancyId={vacancyId}
        hasHh={ways.some((way) => way.id === 'hh')}
        hhTitle={data.hhResumeTitle}
        hhFit={data.hhResumeFit}
        resume={data.circles?.resume}
        hasCompany={companyPath !== null}
      />
    </div>
  );
}

function sourceName(item: LoadedItem): string {
  const source = item.cluster.sources[0];
  return source ? vacancySourceLabel(source) : 'hh.ru';
}

function SaveFailure({ onRetry }: { readonly onRetry: () => void }) {
  return (
    <StatusLine
      state="err"
      text="Не удалось сохранить"
      action={
        <button className="btn is-sm" type="button" onClick={onRetry}>
          Повторить
        </button>
      }
    />
  );
}

/** Процент совпадения и под ним «Требования: N из M есть в профиле» (v04). */
function FitHead({
  fit,
  risk,
  withReqs,
}: {
  readonly fit: VacancyFitState;
  readonly risk?: string;
  /** v04b: при тексте по разделам строки «Требования: N из M» нет — пометки стоят в тексте. */
  readonly withReqs: boolean;
}) {
  const state = fitBlockState(fit.view, fit.failed);
  return (
    <>
      <FitBlock state={state} view={fit.view} onRetry={fit.retry} risk={risk} />
      {state === 'ready' && withReqs ? <ReqsBox view={fit.view} /> : null}
      <RiskLine risk={risk} />
    </>
  );
}

/** Отклик по вакансии уже отправлен — его id, иначе `undefined`. */
function sentResponseId(item: LoadedItem, data: CardData): string | undefined {
  const existing = data.links.byCluster.get(item.cluster.id);
  return appliedOn(existing) ? existing?.id : undefined;
}

interface HeadActionsProps {
  readonly vacancyId: string;
  readonly fit: VacancyFitState;
  readonly save: ReturnType<typeof useSave>;
  readonly responseId: string | undefined;
  readonly risk: string | undefined;
  readonly withReqs: boolean;
}

/** Совпадение, «Требования: N из M» (если текста по разделам нет), «Откликнуться» и «Сохранить». */
function HeadActions({ vacancyId, fit, save, responseId, risk, withReqs }: HeadActionsProps) {
  return (
    <div className="v4-head2">
      <FitHead fit={fit} risk={risk} withReqs={withReqs} />
      <ActBar
        vacancyId={vacancyId}
        responseId={responseId}
        noProfile={fitBlockState(fit.view, fit.failed) === 'none'}
        save={save.button}
      />
      {save.failed ? <SaveFailure onRetry={save.retry} /> : null}
    </div>
  );
}

interface CardBodyProps {
  readonly vacancyId: string;
  readonly item: LoadedItem;
  readonly data: CardData;
  /** `null` — у вакансии нет компании: ссылки на её карточку нет. */
  readonly companyPath: string | null;
  readonly onCompose: (action: ComposeAction) => void;
}

function CardBody({ vacancyId, item, data, companyPath, onCompose }: CardBodyProps) {
  // Отклик, открытый с карточки, называет вакансию с первого кадра.
  useEffect(() => rememberClusters([item]), [item]);
  const fit = useVacancyFit(vacancyId);
  const save = useSave(item, data.links);
  const ways = waysFor(item, data);
  const responseId = sentResponseId(item, data);
  const risk = countryRiskText(item.cluster.remoteScope);
  const [shape, setShape] = useState<TextShape>('reading');
  return (
    <>
      <QuotaLine />
      <div className="col">
        <Head
          item={item}
          companyPath={companyPath}
          save={save.button}
          countryRisk={risk !== undefined}
        />
        <HeadActions
          vacancyId={vacancyId}
          fit={fit}
          save={save}
          responseId={responseId}
          risk={risk}
          withReqs={shape === 'plain'}
        />
        <VacancyText
          clusterId={vacancyId}
          fit={fit.view}
          source={sourceLinkOf(item.cluster, ways)}
          onShape={setShape}
        />
        <WaysBlock
          ways={ways}
          vacancyId={vacancyId}
          responseId={responseId}
          onCompose={onCompose}
        />
      </div>
      <RightColumn
        vacancyId={vacancyId}
        item={item}
        data={data}
        ways={ways}
        companyPath={companyPath}
      />
    </>
  );
}

function Notice({ data }: { readonly data: CardData }) {
  if (data.load === 'loading') {
    return (
      <p className="ls-state" role="status">
        Загружаем вакансию…
      </p>
    );
  }
  if (data.load === 'failed') {
    return (
      <p className="ls-state" role="alert">
        Не удалось загрузить вакансию
        <button className="btn is-sm" type="button" onClick={data.reload}>
          Повторить
        </button>
      </p>
    );
  }
  return (
    <p className="ls-state" role="status">
      {data.load === 'closed' ? 'Вакансия закрыта' : 'Вакансия не найдена'}
      <Link className="btn is-sm" to={buildNodePath('s07')}>
        К подборке
      </Link>
    </p>
  );
}

function Page({ children }: { readonly children: ReactNode }) {
  return (
    <div className="page two v4" data-b640-node="v04" data-b640-section="vacancies">
      {children}
    </div>
  );
}

interface LoadedCardProps {
  readonly vacancyId: string;
  readonly item: LoadedItem;
  readonly data: CardData;
}

/** Карточка или её шаг «Отклик» (a02d): «Написать <имя>» открывает черновик, «Не отправлять» и «Отправил» — назад. */
function LoadedCard({ vacancyId, item, data }: LoadedCardProps) {
  const [compose, setCompose] = useState<ComposeAction | null>(null);
  const company = item.cluster.canonicalCompany;
  const companyPath = companyNodePath(company);
  const back = () => setCompose(null);
  return (
    <>
      <StepTabs vacancyId={vacancyId} composing={compose !== null} onBack={back} />
      <Page>
        {compose ? (
          <ComposeView
            vacancyId={vacancyId}
            item={item}
            data={data}
            action={compose}
            sourceName={sourceName(item)}
            companyPath={companyPath}
            onBack={back}
            onSwitch={setCompose}
          />
        ) : (
          <CardBody
            vacancyId={vacancyId}
            item={item}
            data={data}
            companyPath={companyPath}
            onCompose={setCompose}
          />
        )}
      </Page>
    </>
  );
}

/** Карточка вакансии (узел v04): совпадение, деньги, способы отклика, компания и знакомые. */
export function CardScreen({ vacancyId }: { readonly vacancyId: string }) {
  const data = useCardData(vacancyId);
  useScreenChrome({ crumb: data.item?.cluster.canonicalTitle });
  if (data.item) {
    return <LoadedCard key={vacancyId} vacancyId={vacancyId} item={data.item} data={data} />;
  }
  return (
    <>
      <StepTabs vacancyId={vacancyId} />
      <Page>
        <Notice data={data} />
      </Page>
    </>
  );
}
