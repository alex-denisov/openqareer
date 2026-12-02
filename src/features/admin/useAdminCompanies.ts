import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_FILTERS,
  getCompanies,
  getCompanyCard,
  type CompanyCardData,
  type CompanyListFilters,
  type CompanyListItem,
} from './companiesApi';

const SEARCH_DEBOUNCE_MS = 350;

export interface CompaniesListState {
  readonly items: readonly CompanyListItem[];
  readonly nextCursor: string | null;
  readonly total: number | null;
  readonly computedAt: number | null;
  readonly status: 'loading' | 'ready' | 'error';
}

export type CardState =
  | { status: 'closed' }
  | { status: 'loading'; companyKey: string }
  | { status: 'error'; companyKey: string }
  | { status: 'ready'; companyKey: string; card: CompanyCardData };

export interface AdminCompaniesModel {
  readonly filters: CompanyListFilters;
  readonly list: CompaniesListState;
  readonly card: CardState;
  readonly now: number;
  readonly onFilters: (next: CompanyListFilters) => void;
  readonly onMore: () => void;
  readonly onRetry: () => void;
  readonly onOpen: (companyKey: string) => void;
}

const INITIAL: CompaniesListState = {
  items: [],
  nextCursor: null,
  total: null,
  computedAt: null,
  status: 'loading',
};

function aborted(error: unknown, controller: AbortController): boolean {
  return (
    controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')
  );
}

function useCompaniesList(filters: CompanyListFilters) {
  const [list, setList] = useState<CompaniesListState>(INITIAL);
  const [now, setNow] = useState(() => Date.now());
  const request = useRef<AbortController | null>(null);

  const load = useCallback((applied: CompanyListFilters, base: CompaniesListState | null) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const start = base ?? INITIAL;
    setList({ ...start, status: 'loading' });
    getCompanies({ filters: applied, cursor: base?.nextCursor ?? null }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setNow(Date.now());
        setList({
          items: [...start.items, ...page.items],
          nextCursor: page.nextCursor,
          total: page.total ?? start.total,
          computedAt: page.freshness?.computedAt ?? start.computedAt,
          status: 'ready',
        });
      })
      .catch((error: unknown) => {
        if (!aborted(error, controller)) setList({ ...start, status: 'error' });
      });
  }, []);

  const settled = useRef(false);
  useEffect(() => {
    settled.current = false;
    const timer = window.setTimeout(
      () => {
        settled.current = true;
        load(filters, null);
      },
      filters === EMPTY_FILTERS ? 0 : SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [filters, load]);
  useEffect(() => () => request.current?.abort(), []);

  const onMore = useCallback(() => {
    if (!settled.current) return;
    load(filters, list);
  }, [filters, list, load]);
  const onRetry = useCallback(
    () => load(filters, list.items.length > 0 ? list : null),
    [filters, list, load],
  );
  return { list, now, onMore, onRetry };
}

function useCompanyCard() {
  const [card, setCard] = useState<CardState>({ status: 'closed' });
  const request = useRef<AbortController | null>(null);
  const openKey = useRef<string | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const close = useCallback(() => {
    request.current?.abort();
    openKey.current = null;
    setCard({ status: 'closed' });
  }, []);

  const open = useCallback(
    (companyKey: string) => {
      if (openKey.current === companyKey) return close();
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      openKey.current = companyKey;
      setCard({ status: 'loading', companyKey });
      getCompanyCard(companyKey, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setCard({ status: 'ready', companyKey, card: data });
        })
        .catch((error: unknown) => {
          if (!aborted(error, controller)) setCard({ status: 'error', companyKey });
        });
    },
    [close],
  );
  return { card, open, close };
}

/** B817 stage 1: filters, paged list and one open card; a stale answer is never written. */
export function useAdminCompanies(): AdminCompaniesModel {
  const [filters, setFilters] = useState<CompanyListFilters>(EMPTY_FILTERS);
  const { list, now, onMore, onRetry } = useCompaniesList(filters);
  const { card, open, close } = useCompanyCard();
  const onFilters = useCallback(
    (next: CompanyListFilters) => {
      close();
      setFilters(next);
    },
    [close],
  );
  return { filters, list, card, now, onFilters, onMore, onRetry, onOpen: open };
}
