import { requiresAnalyticsDocumentNavigation } from './features/site/analyticsNavigation';
import { authReturnPath } from './features/site/resumeBuilder/resumeBuilderStorage';
import { RESUME_BUILDER_PATH } from './features/site/resumeBuilder/resumeBuilderContent';
import { preloadablePage } from './features/site/preloadablePage';
import { completeCandidateWorkspace } from './features/workspace/workspaceCompletionApi';
import {
  clearCountryFitScenario,
  saveWithCountryFitTransfer,
} from './features/site/countryFitScenario';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  getCandidateWorkspace,
  getSession,
  putCandidateWorkspace,
  type AuthUser,
} from './features/coach/coachApi';
import {
  CoachApiError,
  getStoredSessionToken,
  SESSION_TOKEN_STORAGE_KEY,
  SESSION_EXPIRED_EVENT,
  setStoredSessionToken,
} from './features/coach/apiClient';
import {
  mirrorDesktopSessionToken,
  readSavedDesktopSessionToken,
  restoreDesktopSessionToken,
} from './services/desktop/desktopSessionToken';
import { AppErrorBoundary } from './features/shell/AppErrorBoundary';
import { loadCareerWorkspaceShell } from './features/shell/careerWorkspaceLoader';
import { CareerShellBootstrap } from './features/shell/CareerShellBootstrap';
import { loadCabinetB640 } from './features/b640/loadCabinetB640';
import { CabinetB640Bootstrap } from './features/b640/CabinetB640Bootstrap';
import { legalSlugFromPath } from '../shared/legalRegistry';
import { getLoadedAuthPages, loadAuthPages } from './features/site/authPagesLoader';
import {
  desktopSessionFailureRequiresSignOut,
  resolvedDesktopSessionPath,
} from './features/site/desktopSessionRouting';
import { isTauriEnvironment } from './services/desktop/desktopBridge';
import {
  clearWorkspace,
  loadWorkspace,
  saveWorkspace,
  WORKSPACE_OWNER_KEY,
  WORKSPACE_STORAGE_KEY,
  type CandidateWorkspace,
  type WorkspaceInput,
} from './features/workspace/workspaceStorage';
import type { ResumeImportSource } from './features/resume/resumeApi';
import { clearCareerCabinetCache } from './features/cabinet/careerCabinetCache';
import { SESSION_EXPIRED_TEXT } from './features/onboarding/firstRunSpecialState';
import { readRememberedCabinetB640, rememberSignedIn } from './features/site/signedInFlag';
import { APP_SIGN_IN_PATH } from './features/site/appSignIn';

const EXPIRED_SESSION_NOTICE = SESSION_EXPIRED_TEXT;

const AdminConsole = lazy(() => loadAdminConsole());
const CareerWorkspaceShell = lazy(async () => {
  const module = await loadCareerWorkspaceShell();
  markAppReady();
  return { default: module.CareerWorkspaceShell };
});
const CabinetB640 = lazy(async () => {
  const module = await loadCabinetB640();
  markAppReady();
  return { default: module.CabinetB640 };
});
// B760: устройство, где новый кабинет уже открывался, грузит его код рядом с /auth/me,
// а не после ответа сессии. Сбой загрузки здесь молчит: lazy выше повторит и покажет ошибку.
if (readRememberedCabinetB640()) void loadCabinetB640().catch(() => undefined);
const landingPage = preloadablePage(loadLandingPage);
const LandingPage = landingPage.Page;
const AuthSiteFrame = lazy(() =>
  loadAuthPages().then((module) => ({ default: module.AuthSiteFrame })),
);
const resumeBuilderPage = preloadablePage(() =>
  import('./features/site/resumeBuilder/resumeBuilderRoute').then((module) => ({
    default: module.ResumeBuilderPage,
  })),
);
const ResumeBuilderPage = resumeBuilderPage.Page;
const countryFitPage = preloadablePage(() =>
  import('./features/site/CountryFitPage').then((module) => ({ default: module.CountryFitPage })),
);
const CountryFitPage = countryFitPage.Page;
const relocationPage = preloadablePage(() =>
  import('./features/site/relocationRoute').then((module) => ({ default: module.RelocationPage })),
);
const RelocationPage = relocationPage.Page;
const salaryCalculatorPage = preloadablePage(() =>
  import('./features/site/salaryCalculatorRoute').then((module) => ({
    default: module.SalaryCalculatorPage,
  })),
);
const SalaryCalculatorPage = salaryCalculatorPage.Page;
const faqPage = preloadablePage(() =>
  import('./features/site/publicDocsRoute').then((module) => ({ default: module.FaqPage })),
);
const FaqPage = faqPage.Page;
const tariffsPage = preloadablePage(() =>
  import('./features/site/publicDocsRoute').then((module) => ({ default: module.TariffsPage })),
);
const TariffsPage = tariffsPage.Page;
const supportPage = preloadablePage(() => loadHelpPage('SupportPage'));
const SupportPage = supportPage.Page;
const notFoundPage = preloadablePage(() => loadHelpPage('NotFoundPage'));
const NotFoundPage = notFoundPage.Page;
const legalDocumentPage = preloadablePage(loadLegalDocumentPage);
const LegalDocumentPage = legalDocumentPage.Page;

const PUBLIC_PAGE_PRELOADS: Readonly<Record<string, () => Promise<void>>> = {
  '/': landingPage.preload,
  '/index.html': landingPage.preload,
  [RESUME_BUILDER_PATH]: resumeBuilderPage.preload,
  '/tools/country-fit': countryFitPage.preload,
  '/tools/relocation': relocationPage.preload,
  '/tools/salary-calculator': salaryCalculatorPage.preload,
  '/faq': faqPage.preload,
  '/tariffs': tariffsPage.preload,
  '/support': supportPage.preload,
};

/**
 * B577: loads the public page for `path` before the first mount, so React
 * draws it in one commit instead of an empty root and then the page again.
 * Resolves at once for paths that are not public pages.
 */
export function preloadPublicPage(path: string): Promise<void> {
  const page = path === '/' ? '/' : path.replace(/\/$/u, '');
  if (legalSlugFromPath(path)) return legalDocumentPage.preload();
  return PUBLIC_PAGE_PRELOADS[page]?.() ?? Promise.resolve();
}
const LoginPage = lazy(() => loadAuthPages().then((module) => ({ default: module.LoginPage })));
const SignupPage = lazy(() => loadAuthPages().then((module) => ({ default: module.SignupPage })));
const EmailVerificationPage = lazy(() =>
  import('./features/site/EmailVerificationPage').then((module) => ({
    default: module.EmailVerificationPage,
  })),
);
const ResetPasswordPage = lazy(() =>
  loadAuthPages().then((module) => ({ default: module.ResetPasswordPage })),
);
const AppSignInPage = lazy(() =>
  import('./features/site/AppSignInPage').then((module) => ({ default: module.AppSignInPage })),
);

/** B589: `/` in the .app is the cabinet, the landing is not in its bundle. */
function navigateDesktopHome(setPath: (path: string) => void) {
  window.history.pushState(null, '', '/app');
  setPath('/app');
  window.scrollTo(0, 0);
}

function importSourceOf(source: WorkspaceInput['resumeSource']): ResumeImportSource {
  if (source === 'linkedin-pdf') return 'linkedin';
  if (source === 'hh-pdf') return 'hh';
  if (source === 'pdf') return 'pdf';
  return 'text';
}

async function loadAdminConsole() {
  if (typeof document !== 'undefined') {
    await import('./features/admin/admin-console.css');
    await import('./features/admin/admin-linkedin-remote-login.css');
    await import('./features/admin/admin-coverage.css');
    await import('./features/admin/admin-companies.css');
  }
  const module = await import('./features/admin/AdminConsole');
  markAppReady();
  return { default: module.AdminConsole };
}

async function loadLandingPage() {
  if (typeof document !== 'undefined') await import('./features/site/landing.css');
  const module = await import('./features/site/LandingPage');
  markAppReady();
  return { default: module.LandingPage };
}

async function loadHelpPage(name: 'SupportPage' | 'NotFoundPage') {
  const module = await import('./features/site/PublicHelpPages');
  markAppReady();
  return { default: module[name] };
}

async function loadLegalDocumentPage() {
  if (typeof document !== 'undefined') await import('./features/site/landing.css');
  const module = await import('./features/legal/LegalDocumentPage');
  markAppReady();
  return { default: module.LegalDocumentPage };
}

function markAppReady(): void {
  if (typeof document !== 'undefined') {
    document.getElementById('root')?.removeAttribute('aria-busy');
  }
}

interface AppState {
  workspace?: CandidateWorkspace;
  invalidStorage: boolean;
  session?: AuthUser | null;
  onboardingStatusKnown: boolean;
  onboardingComplete: boolean;
}

export default function App() {
  const [isDesktop] = useState(() => isTauriEnvironment());
  // Keep the component identity stable if a later navigation warms the loader.
  const [startupAuthPages] = useState(getLoadedAuthPages);
  const [isResolvingSession, setIsResolvingSession] = useState(true);
  const [currentPath, setCurrentPath] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname;
      if (isTauriEnvironment() && (path === '/' || path === '' || path === '/index.html')) {
        return '/app';
      }
      return path;
    }
    return '/';
  });
  const [state, setState] = useState<AppState>({
    invalidStorage: false,
    onboardingStatusKnown: false,
    onboardingComplete: false,
  });
  const [storageError, setStorageError] = useState<string>();
  const [sessionError, setSessionError] = useState<string>();
  // Почему кандидат снова видит форму входа — одной фразой на самой форме
  // (PRB-038); без неё выброс на вход посреди работы выглядит поломкой.
  const [signInNotice, setSignInNotice] = useState<string>();
  const expiredSessionNotice = useRef(false);
  const sessionRevision = useRef(0);

  const navigate = useCallback(
    (path: string) => {
      if (typeof window !== 'undefined') {
        // B535: navigating to the page already open (the session check sends an
        // anonymous visitor to `/`) must not throw the reader back to the top.
        const here = `${window.location.pathname}${window.location.search}`;
        if (path === here) return;
        if (isDesktop && path === '/') {
          navigateDesktopHome(setCurrentPath);
          return;
        }
        if (requiresAnalyticsDocumentNavigation(here, path, isDesktop)) {
          window.location.assign(path);
          return;
        }
        window.history.pushState(null, '', path);
        setCurrentPath(path);
        window.scrollTo(0, 0);
      }
    },
    [isDesktop],
  );

  const resolveSession = useCallback(async () => {
    const revision = ++sessionRevision.current;
    setIsResolvingSession(true);
    if (isDesktop) {
      await restoreDesktopSessionToken({
        readSaved: readSavedDesktopSessionToken,
        getLocal: getStoredSessionToken,
        setLocal: (saved) => window.localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, saved),
      });
      if (revision !== sessionRevision.current) return;
    }
    const token = getStoredSessionToken();
    // A token signed in before B327 lives only in WebKit: save it now so the
    // next quit cannot lose it.
    if (isDesktop && token) mirrorDesktopSessionToken(token);
    const isCurrent = () =>
      revision === sessionRevision.current && token === getStoredSessionToken();
    setSessionError(undefined);
    // The desktop companion has no useful anonymous workspace: its only
    // session credential is the bearer token stored by auth responses. Do not
    // wait on a network request when that credential is absent; route straight
    // to the account form so a fresh install is usable immediately.
    if (isDesktop && !getStoredSessionToken()) {
      setState({
        session: null,
        invalidStorage: false,
        onboardingStatusKnown: true,
        onboardingComplete: false,
      });
      setIsResolvingSession(false);
      const path = window.location.pathname;
      if (path !== '/login' && path !== '/signup') navigate('/login');
      return;
    }
    let session: AuthUser | null | undefined;
    try {
      session = await getSession();
      if (!isCurrent()) return;
      // B574: the public header learns the answer now, not after the workspace read.
      rememberSignedIn(Boolean(session), session?.role, session?.features?.cabinetB640);
      if (session?.emailVerified === false) {
        setState({
          session,
          workspace: undefined,
          invalidStorage: false,
          onboardingStatusKnown: true,
          onboardingComplete: false,
        });
        if (window.location.pathname !== '/verify-email') navigate('/verify-email');
        return;
      }
      // B760: новому кабинету нужна только сессия — он открывается сразу, а чтение
      // рабочего пространства (нужно прежней оболочке) идёт следом, не задерживая строки s07.
      if (session?.features?.cabinetB640 === true) {
        const known = session;
        setState((current) => ({ ...current, session: known }));
      }
      const result = loadWorkspace(window.localStorage, session?.candidateId ?? null);
      // The server is authoritative for the onboarding gate. A local copy may
      // be stale, so keep the shell skeleton visible until this read succeeds.
      const remote = session?.candidateId ? await getCandidateWorkspace() : null;
      if (!isCurrent()) return;
      let workspace: CandidateWorkspace | undefined;
      if (result.status === 'ready') {
        // A valid local copy is authoritative until write-through confirms a
        // newer server version. Avoid loading the analysis engine just to
        // return this exact value while the shell is bootstrapping.
        workspace = result.workspace;
      } else if (session?.candidateId && remote) {
        const { resolveCandidateWorkspace } =
          await import('./features/workspace/workspaceHydration');
        workspace = resolveCandidateWorkspace({ local: result, remote });
      }
      setState({
        session,
        workspace,
        invalidStorage: result.status === 'invalid' && !workspace,
        onboardingStatusKnown: true,
        onboardingComplete: Boolean(remote || workspace),
      });
      if (isDesktop) {
        const resolvedPath = resolvedDesktopSessionPath(window.location.pathname, session);
        if (resolvedPath) navigate(resolvedPath);
      }
    } catch (error) {
      if (!isCurrent()) return;
      const sessionErrorCode = error instanceof CoachApiError ? error.code : undefined;
      if (desktopSessionFailureRequiresSignOut(isDesktop, sessionErrorCode)) {
        setStoredSessionToken(null);
        clearCareerCabinetCache();
        setState({
          session: null,
          invalidStorage: false,
          onboardingStatusKnown: true,
          onboardingComplete: false,
        });
        setIsResolvingSession(false);
        navigate('/login');
        return;
      }
      setSessionError(
        session?.candidateId
          ? 'Не удалось подтвердить профиль. Повторите проверку, чтобы продолжить.'
          : 'Не удалось проверить аккаунт. Локальные карьерные данные скрыты до восстановления связи.',
      );
      setState({
        session,
        invalidStorage: false,
        onboardingStatusKnown: !session?.candidateId,
        onboardingComplete: false,
      });
    } finally {
      if (isCurrent()) setIsResolvingSession(false);
    }
  }, [isDesktop, navigate]);

  // Окна входа LinkedIn и hh.ru живут в хранилище своего аккаунта: общее
  // хранилище показывало второму аккаунту сессию первого (INC-039).
  const connectorAccount =
    state.session === undefined ? undefined : (state.session?.username ?? null);
  useEffect(() => {
    if (!isDesktop || connectorAccount === undefined) return;
    void import('./features/connections/connectorSession')
      .then(({ bindConnectorAccount }) => bindConnectorAccount(connectorAccount))
      .catch(() => false);
  }, [isDesktop, connectorAccount]);

  useEffect(() => {
    if (state.session !== undefined) {
      rememberSignedIn(
        Boolean(state.session),
        state.session?.role,
        state.session?.features?.cabinetB640,
      );
    }
  }, [state.session]);

  useEffect(() => {
    void resolveSession();
    return () => {
      sessionRevision.current += 1;
    };
  }, [resolveSession]);

  // Первый `401` с кандидатского маршрута при показанном профиле: сессия истекла
  // на сервере, пока кабинет был открыт. Уходим на вход целиком и один раз —
  // иначе каждый экран пишет своё «нужна сессия» поверх живого профиля (PRB-038).
  // Слушатель стоит всегда: первый 401 приходит ещё при старте, до того как
  // ответ `/auth/me` попал в state. `null` — кандидат уже разлогинен, молчим.
  const sessionRef = useRef(state.session);
  sessionRef.current = state.session;
  useLayoutEffect(() => {
    const handleExpired = () => {
      if (sessionRef.current === null) return;
      sessionRevision.current += 1;
      setStoredSessionToken(null);
      clearCareerCabinetCache();
      setIsResolvingSession(false);
      setState({
        session: null,
        invalidStorage: false,
        onboardingStatusKnown: true,
        onboardingComplete: false,
      });
      setSessionError(undefined);
      expiredSessionNotice.current = true;
      setSignInNotice(EXPIRED_SESSION_NOTICE);
      navigate('/login');
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, handleExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleExpired);
  }, [navigate]);

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (state.session === undefined) return;
    const handleStorage = (event: StorageEvent) => {
      if (
        event.storageArea !== window.localStorage ||
        (event.key !== WORKSPACE_STORAGE_KEY && event.key !== WORKSPACE_OWNER_KEY)
      ) {
        return;
      }
      const result = loadWorkspace(window.localStorage, state.session?.candidateId ?? null);
      setState((current) => ({
        ...current,
        workspace: result.status === 'ready' ? result.workspace : undefined,
        invalidStorage: result.status === 'invalid',
      }));
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [state.session]);

  function persist(workspace: CandidateWorkspace, writeServer = true) {
    try {
      if (state.session?.candidateId) {
        saveWithCountryFitTransfer(
          () => saveWorkspace(window.localStorage, workspace, state.session!.candidateId!),
          workspaceInputOf(workspace).constraints,
        );
        // Write through, so the answers survive this browser.
        if (writeServer)
          void putCandidateWorkspace(workspaceInputOf(workspace)).catch(() => {
            setStorageError(
              'Ответы сохранены в этом браузере, но не на сервере. Они могут не открыться на другом устройстве.',
            );
          });
      } else {
        clearWorkspace(window.localStorage);
      }
      setStorageError(undefined);
    } catch {
      setStorageError(
        'Браузер не разрешил сохранить изменения. Проверьте настройки локального хранения.',
      );
    }
    setState((current) => ({
      ...current,
      workspace,
      invalidStorage: false,
    }));
  }

  /**
   * Returns a promise while the import is still running, so the shell knows
   * when the cabinet may finally read a server that holds the facts. Without
   * it the cabinet's single reading raced the import and always lost
   * (INC-024).
   */
  async function handleSave(input: WorkspaceInput, complete = false): Promise<void> {
    const { prepareCareerWorkspace } = await import('./features/journey/careerJourneyEngine');
    const workspace = prepareCareerWorkspace(input, undefined, state.workspace);
    if (complete && state.session?.candidateId) {
      try {
        await completeCandidateWorkspace(workspaceInputOf(workspace));
      } catch {
        setStorageError('Не удалось завершить настройку на сервере. Повторите сохранение.');
        throw new Error('workspace_completion_failed');
      }
    }
    persist(workspace, !complete);
    // The wizard imports as soon as it reads a document; this is the retry for
    // the case where the candidate registered only after uploading. A failure
    // is shown, never swallowed — a silent 422 is what left Resume Studio empty
    // after a successful-looking import (B148 §3b).
    if (
      input.resumeText.trim().length === 0 ||
      input.resumeImported === true ||
      !state.session?.candidateId
    ) {
      return;
    }
    const { importCandidateResume } = await import('./features/resume/resumeApi');
    try {
      await importCandidateResume({
        text: input.resumeText,
        source: importSourceOf(input.resumeSource),
        fileName: input.resumeFileName,
      });
    } catch (reason) {
      setStorageError(
        reason instanceof Error
          ? `Резюме не удалось сохранить в профиль: ${reason.message}`
          : 'Резюме не удалось сохранить в профиль. Откройте «Резюме» и повторите импорт.',
      );
    }
  }

  function handleClear() {
    try {
      clearWorkspace(window.localStorage);
      setStorageError(undefined);
      setState((current) => ({
        ...current,
        workspace: undefined,
        invalidStorage: false,
      }));
      if (state.session?.candidateId) {
        setState((current) => ({ ...current, onboardingStatusKnown: false }));
        void resolveSession();
      }
    } catch {
      setStorageError('Браузер не разрешил удалить запись. Очистите данные сайта в настройках.');
    }
  }

  function handleSessionChange(session: AuthUser | null) {
    if (session === null) clearCountryFitScenario();
    // A delayed restore must never replace a login/logout completed after it.
    const revision = ++sessionRevision.current;
    const emailVerificationPending = session?.emailVerified === false;
    const result = session?.candidateId
      ? loadWorkspace(window.localStorage, session.candidateId)
      : { status: 'empty' as const };
    setState({
      session,
      workspace: emailVerificationPending
        ? undefined
        : result.status === 'ready'
          ? result.workspace
          : undefined,
      invalidStorage: !emailVerificationPending && result.status === 'invalid',
      onboardingStatusKnown: emailVerificationPending || !session?.candidateId,
      onboardingComplete: false,
    });
    setSessionError(undefined);
    if (session) {
      expiredSessionNotice.current = false;
      setSignInNotice(undefined);
    } else {
      setSignInNotice(expiredSessionNotice.current ? EXPIRED_SESSION_NOTICE : undefined);
    }
    if (session === null) {
      clearCareerCabinetCache();
      setIsResolvingSession(false);
      navigate(isDesktop || expiredSessionNotice.current ? '/login' : '/');
      return;
    }
    if (emailVerificationPending) {
      setIsResolvingSession(false);
      return;
    }
    if (!session?.candidateId) {
      setIsResolvingSession(false);
      return;
    }
    setIsResolvingSession(true);
    const token = getStoredSessionToken();
    const isCurrent = () =>
      revision === sessionRevision.current && token === getStoredSessionToken();
    void getCandidateWorkspace()
      .then(async (remote) => {
        if (!isCurrent()) return;
        let workspace: CandidateWorkspace | undefined;
        if (remote || result.status === 'ready') {
          const { resolveCandidateWorkspace } =
            await import('./features/workspace/workspaceHydration');
          workspace = resolveCandidateWorkspace({ local: result, remote });
        }
        if (!isCurrent()) return;
        setState({
          session,
          workspace,
          invalidStorage: result.status === 'invalid' && !workspace,
          onboardingStatusKnown: true,
          onboardingComplete: Boolean(remote || workspace),
        });
      })
      .catch(() => {
        if (!isCurrent()) return;
        setSessionError('Не удалось подтвердить профиль. Повторите проверку, чтобы продолжить.');
      })
      .finally(() => {
        if (isCurrent()) setIsResolvingSession(false);
      });
  }

  const ReadyAuthSiteFrame = startupAuthPages?.AuthSiteFrame ?? AuthSiteFrame;
  const renderAuthContent = () => {
    // Initial auth bootstrap has already awaited these modules and styles.
    // Render them directly so React.lazy cannot commit a fallback for one frame.
    const ReadyLoginPage = startupAuthPages?.LoginPage ?? LoginPage;
    const ReadySignupPage = startupAuthPages?.SignupPage ?? SignupPage;
    if (currentPath === '/login') {
      return (
        <ReadyLoginPage
          embedded={isDesktop}
          onNavigate={navigate}
          onSessionChange={handleSessionChange}
          nextPath={isDesktop ? '/app' : authReturnPath(window.location.search)}
          notice={signInNotice}
        />
      );
    }
    if (currentPath === '/signup') {
      return (
        <ReadySignupPage
          embedded={isDesktop}
          onNavigate={navigate}
          onSessionChange={handleSessionChange}
          nextPath={isDesktop ? '/app' : authReturnPath(window.location.search)}
        />
      );
    }
    if (currentPath === '/verify-email') {
      return (
        <EmailVerificationPage
          onNavigate={navigate}
          onSessionChange={handleSessionChange}
          session={state.session}
          nextPath={isDesktop ? '/app' : authReturnPath(window.location.search)}
        />
      );
    }
    if (currentPath === '/reset-password') {
      return <ResetPasswordPage onNavigate={navigate} onSessionChange={handleSessionChange} />;
    }
    if (currentPath === APP_SIGN_IN_PATH) {
      return <AppSignInPage session={state.session} onNavigate={navigate} />;
    }
    return null;
  };

  const sessionPending =
    isResolvingSession ||
    state.session === undefined ||
    Boolean(
      state.session?.candidateId &&
      (state.session.emailVerified === false ||
        !state.onboardingStatusKnown ||
        (state.onboardingComplete && !state.workspace)),
    );
  // B649: аккаунт с флагом получает новый кабинет B640; остальным — прежний.
  // Ошибку сессии и неподтверждённый email по-прежнему ведёт прежний экран.
  const b640Session =
    state.session?.features?.cabinetB640 === true &&
    !sessionError &&
    state.session.emailVerified !== false
      ? state.session
      : null;
  // Пока сессия неизвестна, устройство, где новый кабинет уже открывался, видит
  // нейтральный кадр, а не прежнюю оболочку; ошибку сессии показывает прежний экран.
  const b640Expected =
    state.session === undefined && !sessionError && readRememberedCabinetB640();
  const renderLegacyWorkspace = (pending: boolean) => (
    <Suspense fallback={<WorkspaceLoadingFallback />}>
      <CareerWorkspaceShell
        workspace={state.workspace}
        invalidStorage={state.invalidStorage}
        storageError={storageError}
        onSaveWorkspace={handleSave}
        onCompleteWorkspace={(input) => handleSave(input, true)}
        onUpdateWorkspace={persist}
        onClearWorkspace={handleClear}
        session={state.session}
        sessionPending={pending}
        sessionError={sessionError}
        onRetrySession={() => void resolveSession()}
        onOpenLogin={() => navigate('/login')}
        onSessionChange={handleSessionChange}
      />
    </Suspense>
  );
  const renderWorkspace = (pending = sessionPending) =>
    b640Session ? (
      <Suspense fallback={<CabinetB640Bootstrap />}>
        <CabinetB640
          session={b640Session}
          path={currentPath}
          onNavigate={navigate}
          onSessionChange={handleSessionChange}
        />
      </Suspense>
    ) : b640Expected ? (
      <CabinetB640Bootstrap />
    ) : (
      renderLegacyWorkspace(pending)
    );

  // Routing checks
  if (isAdminPath(currentPath)) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <AdminConsole
            session={state.session}
            sessionPending={state.session === undefined}
            onUnauthorized={() => navigate(state.session ? '/app' : '/login')}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  if (isAuthPath(currentPath)) {
    if (isDesktop) {
      if (isResolvingSession) {
        return <AppErrorBoundary>{renderWorkspace(true)}</AppErrorBoundary>;
      }
      return (
        <AppErrorBoundary>
          <div className="desktop-app-container">
            {renderWorkspace(true)}
            <div className="desktop-auth-overlay">
              <Suspense fallback={<AuthLoadingFallback />}>{renderAuthContent()}</Suspense>
            </div>
          </div>
        </AppErrorBoundary>
      );
    }

    return (
      <AppErrorBoundary>
        {/* B535: on the web the auth pages wear the public site palette;
            B574: and the site header and footer. */}
        <div className="ps ps-auth">
          <Suspense fallback={<AuthLoadingFallback />}>
            <ReadyAuthSiteFrame onNavigate={navigate} signedIn={Boolean(state.session)}>
              {renderAuthContent()}
            </ReadyAuthSiteFrame>
          </Suspense>
        </div>
      </AppErrorBoundary>
    );
  }

  const helpPath = currentPath.replace(/\/$/u, '');
  if (helpPath === RESUME_BUILDER_PATH && !isDesktop) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <ResumeBuilderPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }
  if (helpPath === '/tools/country-fit' && !isDesktop) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <CountryFitPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }
  if (helpPath === '/tools/relocation' && !isDesktop) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <RelocationPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }
  if (helpPath === '/tools/salary-calculator' && !isDesktop) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <SalaryCalculatorPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }
  if ((helpPath === '/faq' || helpPath === '/tariffs' || helpPath === '/support') && !isDesktop) {
    const HelpPage = { '/faq': FaqPage, '/tariffs': TariffsPage, '/support': SupportPage }[
      helpPath
    ];
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <HelpPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  const legalSlug = legalSlugFromPath(currentPath);
  if (legalSlug && !isDesktop) {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <LegalDocumentPage
            slug={legalSlug}
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  if (isAppPath(currentPath)) {
    return <AppErrorBoundary>{renderWorkspace()}</AppErrorBoundary>;
  }

  // In desktop companion mode, landing page is never shown: show workspace if logged in or workspace with login gate
  if (isDesktop) {
    if (isResolvingSession || state.session?.candidateId) {
      return <AppErrorBoundary>{renderWorkspace()}</AppErrorBoundary>;
    }
    return (
      <AppErrorBoundary>
        <div className="desktop-app-container">
          {renderWorkspace(true)}
          <div className="desktop-auth-overlay">
            <Suspense fallback={<AuthLoadingFallback />}>
              <LoginPage
                embedded
                onNavigate={navigate}
                onSessionChange={handleSessionChange}
                nextPath="/app"
                notice={signInNotice}
              />
            </Suspense>
          </div>
        </div>
      </AppErrorBoundary>
    );
  }

  if (currentPath !== '/' && currentPath !== '/index.html') {
    return (
      <AppErrorBoundary>
        <Suspense fallback={null}>
          <NotFoundPage
            onNavigate={navigate}
            signedIn={Boolean(state.session)}
            isAdmin={state.session?.role === 'admin'}
          />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  // B589: the .app has no landing; any other path falls back to the cabinet.
  if (isDesktop) return <AppErrorBoundary>{renderWorkspace()}</AppErrorBoundary>;

  // Default: Public landing page at `/`
  return (
    <AppErrorBoundary>
      <Suspense fallback={null}>
        <LandingPage session={state.session} onNavigate={navigate} />
      </Suspense>
    </AppErrorBoundary>
  );
}

function WorkspaceLoadingFallback() {
  return <CareerShellBootstrap />;
}

function AuthLoadingFallback() {
  return <div className="auth-page-container" aria-busy="true" />;
}

export function isAuthPath(path: string): boolean {
  return (
    path === '/login' ||
    path === '/signup' ||
    path === '/reset-password' ||
    path === '/verify-email' ||
    path === APP_SIGN_IN_PATH
  );
}

/** `/admin` and anything under it belong to the administrator console. */
function isAdminPath(path: string): boolean {
  return path === '/admin' || path.startsWith('/admin/');
}

/** `/app` and anything under it belong to the authenticated candidate workspace. */
function isAppPath(path: string): boolean {
  if (typeof window !== 'undefined' && window.location.search.includes('render-shot')) {
    return true;
  }
  return path === '/app' || path.startsWith('/app/');
}

/**
 * Only the candidate's own answers travel to the server; the derived analysis
 * is rebuilt from them and the dossier, so storing it twice would let the two
 * copies disagree.
 */
function workspaceInputOf(workspace: CandidateWorkspace): WorkspaceInput {
  return {
    careerGoal: workspace.careerGoal,
    resumeText: workspace.resumeText,
    resumeSource: workspace.resumeSource,
    resumeFileName: workspace.resumeFileName,
    resumePageCount: workspace.resumePageCount,
    targetDirection: workspace.targetDirection,
    regions: workspace.regions,
    currentSituation: workspace.currentSituation,
    constraints: workspace.constraints,
    urgency: workspace.urgency,
    linkedinUrl: workspace.linkedinUrl,
    hhUrl: workspace.hhUrl,
    resumeImported: workspace.resumeImported,
  };
}
