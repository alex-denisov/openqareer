/**
 * Web-server copy of `market_reports` and prepared 2026 dashboard extras, refreshed
 * with the sitemap files (`scheduleCatalogSitemapRefresh`). HTTP and llms.txt read memory only.
 */
import type { MarketDashboardExtras, MarketReport } from '../../shared/marketReport';
import type { PublicPage } from '../../shared/publicPages';
import { publishableReports, reportPages } from './marketReport';

let reports: readonly MarketReport[] = [];
let dashboardExtras: MarketDashboardExtras | null = null;

export function setMarketReports(next: readonly MarketReport[]): void {
  reports = publishableReports(next);
}

export function getMarketReports(): readonly MarketReport[] {
  return reports;
}

export function setMarketDashboardExtras(next: MarketDashboardExtras | null): void {
  if (next) dashboardExtras = next;
}

export function getMarketDashboardExtras(): MarketDashboardExtras | null {
  return dashboardExtras;
}

export function getMarketReportPages(): PublicPage[] {
  return reportPages(reports);
}

/** Test seam. */
export function resetMarketReports(): void {
  reports = [];
  dashboardExtras = null;
}
