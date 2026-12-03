/** Yearly vacancy market report: one living page, `/reports`. Shared shape and helpers. */

export const MARKET_REPORTS_ROOT = '/reports';
/** A figure from fewer observations is an anecdote; it is not printed. */
export const MIN_REPORT_SAMPLE = 5;

export interface MarketReportSalaryGroup {
  readonly currency: string;
  readonly period: 'hour' | 'month' | 'year';
  readonly sample: number;
  readonly medianLow: number;
  readonly medianHigh: number;
}

export interface MarketReportRole {
  readonly slug: string;
  readonly label: string;
  readonly count: number;
}

export interface MarketSourceGroup {
  readonly category: string;
  readonly count: number;
  readonly sources: number;
}

export interface MarketNamedSource {
  readonly name: string;
  readonly count: number;
}

export interface MarketDashboardRoleLink {
  readonly role: string;
  readonly label: string;
  readonly sampleSize: number;
  readonly indexable: boolean;
}

export interface MarketSkillAggregate {
  readonly name: string;
  readonly mentions: number;
}

export interface MarketDashboardExtras {
  readonly updatedAt: string;
  readonly activePoolVacancies: number;
  readonly sourcesCount: number;
  readonly sourceGroups: readonly MarketSourceGroup[];
  readonly topSources: readonly MarketNamedSource[];
  readonly topSalaryRoles: readonly MarketDashboardRoleLink[];
  readonly topSkills: readonly MarketSkillAggregate[];
}

export interface MarketReport {
  /** `YYYY`: the calendar year the report covers. */
  readonly year: string;
  /** `YYYY-MM-DD`: date of computation. */
  readonly generatedAt: string;
  /** Deduplicated vacancies (clusters) first published since 1 January of the year. */
  readonly vacancies: number;
  /** Source records behind them; one vacancy may appear on several boards. */
  readonly sourceRecords: number;
  /** Remote vacancies; absent when the year is below the sample floor. */
  readonly remote?: number;
  readonly withPeriodisedRange: number;
  readonly salaryGroups: readonly MarketReportSalaryGroup[];
  /** Currency+period groups not printed: sample below MIN_REPORT_SAMPLE. */
  readonly hiddenSalaryGroups: number;
  readonly topRoles: readonly MarketReportRole[];
}

/** A reading of the open catalog taken now (landing stats): the stock, not the flow. */
export interface MarketLiveCounts {
  readonly updatedAt: string;
  readonly activeCount: number;
  readonly remoteCount: number;
  readonly companies?: number;
  readonly newToday?: number;
}

export function isReportYear(value: string): boolean {
  return /^20\d{2}$/u.test(value);
}

export function marketReportTitle(year: string): string {
  return `Рынок труда и вакансии ${year}`;
}

/** «2026-01-01»…«2026-12-02»: from 1 January to the day of computation. */
export function yearRange(year: string, generatedAt: string): { start: string; end: string } {
  return {
    start: `${year}-01-01`,
    end: generatedAt.startsWith(year) ? generatedAt : `${year}-12-31`,
  };
}
