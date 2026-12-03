import { useState } from 'react';
import type { CandidateStatusToday, TodayStatusModule } from '../../../../shared/candidateStatus';
import { pluralRu } from '../../../../shared/pluralRu';
import { useTodayDay, type TodayDay } from './useTodayDay';
import type { B640Node } from '../routes';
import { BlockError, BlockSkeleton, LeadQuietContext } from './parts';
import { useManualQueue } from '../responses/data/manualQueue';
import { responseEvents } from './responseEventsModel';
import { ResponseEventsBlock } from './ResponseEventsBlock';
import { NextMeetingModule, OnboardingPlanModule, RecordResultModule } from './workingModules';
import { AfterInterviewBlock } from './AfterInterviewBlock';
import { afterInterview } from './afterInterviewModel';
import { buildResponseRow } from '../responses/model/responseRow';
import { ProfessionFitModule, RoleOptionsModule, VacanciesModule } from './roleModules';
import {
  ApplicationsModule,
  MoreActionsModule,
  NextActionModule,
  ProfileQuestionModule,
} from './searchModules';
import { listApplicationsPool, type ApplicationView } from '../../applications/applicationsApi';
import { funnelLine } from './funnelLineModel';
import { getStatusToday } from './statusApi';
import { StatusSignalBlock } from './StatusSignalBlock';
import { StatusStrip } from './StatusStrip';
import { moduleLayout, withoutEvents } from './todayModel';
import { useLoad } from './useLoad';
import { useRoleSkip } from './useRoleSkip';
import { StartScreen } from './StartScreen';
import {
  isWideViewport,
  readStartSkipped,
  rememberStartSkipped,
  startFlowAtEntry,
} from './startModel';

function weeklyTitle(today: TodayDay, fallback: string): string {
  const count = today.snapshot?.digest.newVacancies ?? 0;
  return count > 0
    ? pluralRu(count, ['новая вакансия', 'новые вакансии', 'новых вакансий'])
    : fallback;
}

interface ModuleProps {
  readonly module: TodayStatusModule;
  readonly status: CandidateStatusToday;
  readonly today: TodayDay;
  /** Первый модуль левой колонки: у него главная кнопка экрана. */
  readonly lead: boolean;
  readonly onSkipRole: () => void;
}

function TodayModule({ module, status, today, lead, onSkipRole }: ModuleProps) {
  switch (module.key) {
    case 'next_action':
      return <NextActionModule today={today} lead={lead} />;
    case 'applications_summary':
      return status.status === 'job_search' ? (
        <MoreActionsModule today={today} />
      ) : (
        <ApplicationsModule today={today} />
      );
    case 'profile_question':
      return <ProfileQuestionModule title={module.title} />;
    case 'weekly_vacancies':
      return <VacanciesModule title={weeklyTitle(today, module.title)} lead={lead} />;
    case 'role_vacancies':
      return <VacanciesModule title={module.title} lead={lead} />;
    case 'role_options':
      return <RoleOptionsModule title={module.title} onSkip={onSkipRole} />;
    case 'profession_fit':
      return <ProfessionFitModule title={module.title} />;
    case 'onboarding_plan':
      return <OnboardingPlanModule title={module.title} />;
    case 'next_meeting':
      return <NextMeetingModule title={module.title} />;
    case 'record_result':
      return <RecordResultModule title={module.title} />;
    default:
      return null;
  }
}

async function loadApplications(signal: AbortSignal): Promise<readonly ApplicationView[]> {
  return (await listApplicationsPool({}, signal)).items;
}

/** Макет s03b: прошедшее интервью без разбора. */
function useApplicationsToday() {
  const applications = useLoad(loadApplications);
  const items = applications.state === 'ready' ? applications.data : null;
  const manual = useManualQueue();
  const now = new Date();
  return {
    items,
    events: items ? responseEvents(items, now, manual) : [],
    debrief: items ? afterInterview(items, now, (item) => buildResponseRow(item, now)) : null,
  };
}

interface TodayBodyProps {
  readonly status: CandidateStatusToday;
  readonly today: TodayDay;
  readonly revertedTitle: string | null;
  readonly onReverted: (title: string) => void;
}

function skipRoleOptions(
  modules: readonly TodayStatusModule[],
  skipped: boolean,
): readonly TodayStatusModule[] {
  return skipped ? modules.filter((module) => module.key !== 'role_options') : modules;
}

function TodayBody({ status, today, revertedTitle, onReverted }: TodayBodyProps) {
  const [roleSkipped, skipRole] = useRoleSkip();
  const layout = moduleLayout(status.status, skipRoleOptions(status.modules, roleSkipped));
  const { items, events, debrief } = useApplicationsToday();
  const { snapshot } = today;
  const shown = new Set(events.map((event) => event.id));
  const day = snapshot ? { ...today, snapshot: withoutEvents(snapshot, shown) } : today;
  const funnel = items ? funnelLine(items, status.since) : null;
  // s04: при «Присматриваюсь» вопрос над колонками, иначе — справа (s05b); сбой откликов прячет строку пути.
  const wideSignal = status.status === 'looking' || layout.side.length === 0;
  const [signalShown, setSignalShown] = useState(false);
  const questionOnTop = wideSignal && signalShown;
  const signal = (
    <StatusSignalBlock statusTitle={status.title} wide={wideSignal} onShown={setSignalShown} />
  );
  const modules = (list: readonly TodayStatusModule[], withLead: boolean) =>
    list.map((module, index) => (
      <TodayModule
        key={module.key}
        module={module}
        status={status}
        today={day}
        lead={withLead && index === 0}
        onSkipRole={skipRole}
      />
    ));
  return (
    <LeadQuietContext.Provider value={events.length > 0 || questionOnTop}>
      <StatusStrip
        status={status}
        revertedTitle={revertedTitle}
        onReverted={onReverted}
        funnel={funnel}
        withoutRow={questionOnTop}
      />
      {wideSignal ? signal : null}
      <div className="col">
        {/* Макет s05b: события откликов первыми в левой колонке; нет событий — блока нет. */}
        <ResponseEventsBlock events={events} />
        {debrief && <AfterInterviewBlock data={debrief} />}
        {modules(layout.main, debrief === null)}
      </div>
      {layout.side.length > 0 ? (
        <div className="col">
          {wideSignal ? null : signal}
          {modules(layout.side, false)}
        </div>
      ) : null}
    </LeadQuietContext.Provider>
  );
}

function useStartFlow(status: ReturnType<typeof useLoad<CandidateStatusToday>>) {
  const [startFlow, setStartFlow] = useState<boolean | null>(null);
  const flowOn =
    startFlow ??
    (status.state === 'ready' &&
      startFlowAtEntry(status.data.chosen, readStartSkipped(), isWideViewport()));
  return { flowOn, setStartFlow };
}

/** s03 «Сегодня»: модули по выбранному статусу кандидата (B650, B665). */
export function TodayScreen({ node }: { readonly node: B640Node }) {
  const status = useLoad(getStatusToday);
  const [revertedTitle, setRevertedTitle] = useState<string | null>(null);
  const today = useTodayDay();
  const { flowOn, setStartFlow } = useStartFlow(status);
  const twoColumns =
    status.state === 'ready' &&
    !flowOn &&
    moduleLayout(status.data.status, status.data.modules).side.length > 0;
  return (
    <div
      className={twoColumns ? 'page two' : 'page one'}
      data-b640-node={node.code}
      data-b640-section={node.section}
    >
      {status.state === 'loading' ? (
        <div className="col">
          <BlockSkeleton label="Загружаем «Сегодня»" rows={3} />
        </div>
      ) : null}
      {status.state === 'error' ? (
        <div className="col">
          <BlockError text="Не удалось загрузить «Сегодня»." onRetry={status.retry} />
        </div>
      ) : null}
      {status.state === 'ready' && flowOn ? (
        <StartScreen
          onGoalSaved={() => setStartFlow(true)}
          onFinish={() => {
            rememberStartSkipped();
            setStartFlow(false);
            status.retry();
          }}
        />
      ) : null}
      {status.state === 'ready' && !flowOn ? (
        <TodayBody
          status={status.data}
          today={today}
          revertedTitle={revertedTitle}
          onReverted={(title) => {
            setRevertedTitle(title);
            status.retry();
          }}
        />
      ) : null}
    </div>
  );
}
