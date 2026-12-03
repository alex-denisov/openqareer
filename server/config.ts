import { readVertexConfig, type VertexConfig } from './providers/vertexAi';
import { dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS } from '../shared/applicationArchive';
import { DEFAULT_MX_CHECK_BYPASS_DOMAINS } from './auth/emailDomainCheck';
import {
  allowedModels,
  getProviderCatalogStatus,
  modelRegistry,
  PROVIDER_IDS,
  type ProviderCatalogStatus,
  type ProviderId,
} from './providers/modelRegistry';
import {
  readCloudflareGatewayConfig,
  type CloudflareGatewayConfig,
} from './providers/cloudflareAiGateway';
import type { ProviderQueueEntry } from './providers/providerQueue';
import type { RobokassaGatewayConfig } from './billing/robokassaProtocol';

declare const __OPENQAREER_RELEASE__: string;

const supportedModels = ['gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-luna'] as const;

const configSchema = z.object({
  OPENQAREER_HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  OPENQAREER_PORT: z.coerce.number().int().min(1).max(65_535).default(3_210),
  OPENQAREER_OPENAI_API_KEY: z.string().min(20).optional(),
  OPENQAREER_OPENROUTER_API_KEY: z.string().min(20).optional(),
  OPENQAREER_HIBP_API_KEY: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_EXA_API_KEY: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_YOUTUBE_API_KEY: blankAsUnset(z.string().min(1).max(2_048)),
  // Empty placeholders in the env file mean «not configured yet» (B266).
  OPENQAREER_TELEGRAM_BOT_TOKEN: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/u)
      .optional(),
  ),
  OPENQAREER_TELEGRAM_OWNER_CHAT_ID: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z
      .string()
      .regex(/^-?\d{3,20}$/u)
      .optional(),
  ),
  OPENQAREER_TELEGRAM_WEBHOOK_SECRET: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(32).max(256).regex(/^[A-Za-z0-9_-]+$/u).optional(),
  ),
  OPENQAREER_PREVIEW_API_TOKEN: z.string().min(32),
  OPENQAREER_DATA_ENCRYPTION_KEY: z.string().transform((value, context) => {
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length !== 32) {
      context.addIssue({
        code: 'custom',
        message: 'data encryption key must decode to 32 bytes',
      });
      return z.NEVER;
    }
    return decoded;
  }),
  OPENQAREER_DATABASE_PATH: z.string().min(1).default('data/openqareer.db'),
  OPENQAREER_APPLICATION_ARCHIVE_STALE_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(3_650)
    .default(DEFAULT_APPLICATION_ARCHIVE_STALE_DAYS),
  // Подбор по смыслу (B267 S3): по умолчанию старое поведение, включается
  // явно, пока не приняты срезы S4/S5 (план §7, риски §8).
  OPENQAREER_MATCH_MODE: z.enum(['legacy', 'semantic']).default('legacy'),
  // Что делать, когда месячный объём консультации исчерпан: ответ продолжается (warn) или консультант не отвечает (block). Неверное значение — ошибка при старте.
  OPENQAREER_CONSULTATION_ON_FULL: z.enum(['warn', 'block']).default('warn'),
  OPENQAREER_LINKEDIN_RUNTIME_ROOT: blankAsUnset(z.string().min(1).max(1_024)),
  OPENQAREER_AI_MODEL: z.enum(supportedModels).default('gpt-5.6-sol'),
  OPENQAREER_PERSONAL_AI_PROVIDER: z.enum(PROVIDER_IDS).default('openai'),
  OPENQAREER_PERSONAL_AI_MODEL: z.string().min(1).optional(),
  OPENQAREER_SYNTHETIC_AI_PROVIDER: z.enum(PROVIDER_IDS).default('openrouter'),
  OPENQAREER_SYNTHETIC_AI_MODEL: z.string().min(1).optional(),
  OPENQAREER_SYNTHETIC_AI_FALLBACK: blankAsUnset(z.string().min(1).max(512)),
  OPENQAREER_PERSONAL_AI_FALLBACK: blankAsUnset(z.string().min(1).max(512)),
  OPENQAREER_STATIC_ROOT: z.string().min(1).optional(),
  OPENQAREER_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info']).default('info'),
  OPENQAREER_ADMIN_USERNAME: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/)
    .optional(),
  OPENQAREER_ADMIN_PASSWORD: z.string().min(16).max(256).optional(),
  OPENQAREER_TEST_CANDIDATE_USERNAME: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/)
    .optional(),
  OPENQAREER_TEST_CANDIDATE_PASSWORD: z.string().min(16).max(256).optional(),
  OPENQAREER_CABINET_B640_USERNAMES: z
    .string()
    .max(8_192)
    .default('')
    .transform(parseCabinetB640Usernames)
    .refine((names) => names.every(isCabinetB640Entry), {
      message: 'expected sign-in names separated by commas, or *',
    }),
  OPENQAREER_RESEND_API_KEY: blankAsUnset(z.string().min(10).max(2_048)),
  OPENQAREER_ACCOUNT_EMAIL_FROM: blankAsUnset(z.string().min(3).max(320)),
  OPENQAREER_EMAIL_VERIFICATION_REQUIRED: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  ),
  /** B642: запись и расшифровка разговоров — выключены до редакции 1.3 юридических документов. */
  OPENQAREER_INTERVIEW_RECORDING_ENABLED: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  ),
  OPENQAREER_EXECUTIVE_REQUEST_CAPACITY: z.coerce.number().int().min(0).max(10_000).default(0),
  OPENQAREER_TEST_FIXED_CODE: blankAsUnset(z.string().regex(/^\d{6}$/u)),
  OPENQAREER_MX_CHECK_BYPASS_DOMAINS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z
      .string()
      .default(DEFAULT_MX_CHECK_BYPASS_DOMAINS.join(','))
      .transform(parseEmailMxBypassDomains),
  ),
  OPENQAREER_SEO_SUMMARY_SNAPSHOT_FILE: blankAsUnset(z.string().max(4096).refine(isAbsolute)),
  OPENQAREER_PUBLIC_URL: blankAsUnset(z.string().url().max(2_048)),
  OPENQAREER_ROBOKASSA_MERCHANT_LOGIN: blankAsUnset(z.string().trim().min(1).max(200)),
  OPENQAREER_ROBOKASSA_PASSWORD_1: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_ROBOKASSA_PASSWORD_2: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_ROBOKASSA_TEST_PASSWORD_1: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_ROBOKASSA_TEST_PASSWORD_2: blankAsUnset(z.string().min(1).max(2_048)),
  OPENQAREER_ROBOKASSA_HASH_ALGORITHM: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum(['MD5', 'SHA1', 'SHA256', 'SHA384', 'SHA512']).default('SHA256'),
  ),
  OPENQAREER_ROBOKASSA_TEST_MODE: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  ),
  OPENQAREER_ROBOKASSA_RECURRING_APPROVED: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  ),
  OPENQAREER_ROBOKASSA_VAT: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum([
      'none', 'vat0', 'vat5', 'vat7', 'vat10', 'vat20', 'vat22',
      'vat105', 'vat107', 'vat110', 'vat120', 'vat122',
    ]).optional(),
  ),
  OPENQAREER_ROBOKASSA_PAYMENT_METHOD: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum(['full_payment', 'full_prepayment', 'advance']).optional(),
  ),
  OPENQAREER_ROBOKASSA_TAX_SYSTEM: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.enum(['osn', 'usn_income', 'usn_income_outcome', 'esn', 'patent']).optional(),
  ),
  OPENQAREER_ROBOKASSA_PAYMENT_METHODS: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.string().default('BankCard,SBP,SberPay,TinkoffPay')
      .transform((value) => value.split(',').map((method) => method.trim()).filter(Boolean))
      .pipe(z.array(z.enum(['BankCard', 'SBP', 'SberPay', 'TinkoffPay'])).min(1).max(4)),
  ),
  OPENQAREER_DESKTOP_TUNNEL_SERVER: blankAsUnset(
    z
      .string()
      .min(1)
      .max(253)
      .regex(/^[A-Za-z0-9.-]+$/),
  ),
  OPENQAREER_DESKTOP_TUNNEL_PORT: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce.number().int().min(1).max(65_535).optional(),
  ),
  OPENQAREER_DESKTOP_TUNNEL_SSH_USER: blankAsUnset(z.string().regex(/^[a-z_][a-z0-9_-]{2,31}$/)),
  OPENQAREER_DESKTOP_TUNNEL_SSH_PRIVATE_KEY_BASE64: blankAsUnset(
    z
      .string()
      .min(80)
      .max(16_384)
      .regex(/^[A-Za-z0-9+/=]+$/),
  ),
  OPENQAREER_DESKTOP_TUNNEL_SSH_HOST_KEY_BASE64: blankAsUnset(
    z
      .string()
      .min(40)
      .max(4_096)
      .regex(/^[A-Za-z0-9+/=]+$/),
  ),
  OPENQAREER_DESKTOP_TUNNEL_PROXY_USERNAME: blankAsUnset(
    z.string().regex(/^[A-Za-z0-9_-]{12,64}$/),
  ),
  OPENQAREER_DESKTOP_TUNNEL_PROXY_PASSWORD: blankAsUnset(z.string().min(32).max(128)),
});

/**
 * A blank entry in `.env` means the operator has not configured this value.
 * Treating it as unset keeps the all-or-none provider rule honest instead of
 * failing startup on a template line.
 */
function blankAsUnset(schema: z.ZodString) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional(),
  );
}

/** B649: имена входа приводятся к виду, в котором их хранит вход. */
function parseCabinetB640Usernames(value: string): string[] {
  return value
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

function isCabinetB640Entry(name: string): boolean {
  return name === '*' || /^[a-z0-9][a-z0-9._-]{2,79}$/u.test(name);
}

function parseEmailMxBypassDomains(value: string): string[] {
  return value
    .split(',')
    .map((domain) => domain.trim().toLowerCase().replace(/\.+$/u, ''))
    .filter(Boolean);
}

function readRobokassaConfig(parsed: z.infer<typeof configSchema>): RobokassaGatewayConfig | undefined {
  const configured = [
    parsed.OPENQAREER_ROBOKASSA_MERCHANT_LOGIN,
    parsed.OPENQAREER_ROBOKASSA_PASSWORD_1,
    parsed.OPENQAREER_ROBOKASSA_PASSWORD_2,
    parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_1,
    parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_2,
    parsed.OPENQAREER_ROBOKASSA_VAT,
    parsed.OPENQAREER_ROBOKASSA_PAYMENT_METHOD,
  ].some((value) => value !== undefined) || parsed.OPENQAREER_ROBOKASSA_RECURRING_APPROVED;
  if (!configured) return undefined;

  const activePassword1 = parsed.OPENQAREER_ROBOKASSA_TEST_MODE
    ? parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_1
    : parsed.OPENQAREER_ROBOKASSA_PASSWORD_1;
  const activePassword2 = parsed.OPENQAREER_ROBOKASSA_TEST_MODE
    ? parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_2
    : parsed.OPENQAREER_ROBOKASSA_PASSWORD_2;
  if (!parsed.OPENQAREER_ROBOKASSA_MERCHANT_LOGIN || !activePassword1 || !activePassword2) {
    throw new Error('complete Robokassa credentials are required for the selected mode');
  }
  if (!parsed.OPENQAREER_ROBOKASSA_VAT) {
    throw new Error('OPENQAREER_ROBOKASSA_VAT is required for fiscal receipt itemization');
  }
  if (!parsed.OPENQAREER_ROBOKASSA_PAYMENT_METHOD) {
    throw new Error('OPENQAREER_ROBOKASSA_PAYMENT_METHOD must match the merchant fiscal policy');
  }
  return {
    merchantLogin: parsed.OPENQAREER_ROBOKASSA_MERCHANT_LOGIN,
    password1: parsed.OPENQAREER_ROBOKASSA_PASSWORD_1 ?? '',
    password2: parsed.OPENQAREER_ROBOKASSA_PASSWORD_2 ?? '',
    ...(parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_1
      ? { testPassword1: parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_1 }
      : {}),
    ...(parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_2
      ? { testPassword2: parsed.OPENQAREER_ROBOKASSA_TEST_PASSWORD_2 }
      : {}),
    hashAlgorithm: parsed.OPENQAREER_ROBOKASSA_HASH_ALGORITHM,
    testMode: parsed.OPENQAREER_ROBOKASSA_TEST_MODE,
    recurringApproved: parsed.OPENQAREER_ROBOKASSA_RECURRING_APPROVED,
    vat: parsed.OPENQAREER_ROBOKASSA_VAT,
    paymentMethod: parsed.OPENQAREER_ROBOKASSA_PAYMENT_METHOD,
    ...(parsed.OPENQAREER_ROBOKASSA_TAX_SYSTEM
      ? { taxSystem: parsed.OPENQAREER_ROBOKASSA_TAX_SYSTEM }
      : {}),
    paymentMethods: parsed.OPENQAREER_ROBOKASSA_PAYMENT_METHODS,
  };
}

export interface ServerConfig {
  host: '127.0.0.1';
  port: number;
  openAIKey?: string;
  openRouterKey?: string;
  hibpApiKey?: string;
  exaApiKey?: string;
  /** B668: ключ YouTube Data API v3 (проект Google Cloud); нет ключа — источник не подключён. */
  youtubeApiKey?: string;
  /** B266: owner alerts (plan requests). Both unset → alerts are silently off. */
  telegramBotToken?: string;
  telegramOwnerChatId?: string;
  telegramWebhookSecret?: string;
  publicBaseUrl?: string;
  seoSummarySnapshotFile?: string;
  previewToken: string;
  dataEncryptionKey: Buffer;
  databasePath: string;
  applicationArchiveStaleDays?: number;
  /** Смысловой подбор вакансий по функции и уровню, флаг B267 S3. */
  /** Необязательно для тестовых литералов `ServerConfig`: отсутствие значит legacy. */
  matchMode?: 'legacy' | 'semantic';
  /** Encrypted browser runtime root; must be outside the repository in production. */
  linkedinRuntimeRoot?: string;
  model: string;
  personalProvider?: ProviderId;
  syntheticProvider?: ProviderId;
  syntheticModel?: string;
  /** Названные владельцем запасные ступени очереди по порядку (B183). */
  syntheticFallbacks?: readonly ProviderQueueEntry[];
  personalFallbacks?: readonly ProviderQueueEntry[];
  providerCredentials?: Partial<Record<ProviderId, string>>;
  yandexFolderId?: string;
  staticRoot: string;
  release: string;
  logLevel: 'fatal' | 'error' | 'warn' | 'info';
  secureCookies: boolean;
  /** Runtime enforcement of paid AI entitlements; absent in test config literals. */
  billingEnforcement?: boolean;
  /** Поведение при исчерпанном объёме консультации; по умолчанию warn. */
  consultationOnFull?: 'warn' | 'block';
  allowedOrigins: string[];
  seedAccounts: Array<{
    username: string;
    password: string;
    role: 'candidate' | 'admin';
  }>;
  providerCatalogStatus?: ProviderCatalogStatus[];
  /** Тоннель Cloudflare для Gemini (B183). */
  cloudflareGateway?: CloudflareGatewayConfig;
  vertex?: VertexConfig;
  accountEmail?: {
    apiKey: string;
    from: string;
    publicBaseUrl: string;
  };
  emailVerificationRequired?: boolean;
  /** B642: маршруты записей разговоров; выключено — их нет (404). */
  interviewRecordingEnabled?: boolean;
  emailVerificationFixedCode?: string;
  /** B471: zero means new Executive requests are placed on the waitlist. */
  executiveRequestCapacity?: number;
  emailMxCheckBypassDomains?: readonly string[];
  /** B649: кому включён новый кабинет B640; пусто — никому, `*` — всем. */
  cabinetB640Usernames?: readonly string[];
  desktopTunnel?: DesktopTunnelConfig;
  robokassa?: RobokassaGatewayConfig;
}

interface DesktopTunnelConfig {
  remoteServer: string;
  remotePort: number;
  sshUser: string;
  sshPrivateKeyBase64: string;
  sshHostKeyBase64: string;
  proxyUsername: string;
  proxyPassword: string;
  localSocksPort: number;
  localHttpPort: number;
}

export function readServerConfig(
  environment: NodeJS.ProcessEnv,
  moduleUrl: string = import.meta.url,
): ServerConfig {
  const parsed = configSchema.parse(environment);
  const providerCredentials = readProviderCredentials(environment);
  const personalRoute = resolveProviderRoute({
    provider: parsed.OPENQAREER_PERSONAL_AI_PROVIDER,
    requestedModel:
      parsed.OPENQAREER_PERSONAL_AI_MODEL ??
      (parsed.OPENQAREER_PERSONAL_AI_PROVIDER === 'openai'
        ? parsed.OPENQAREER_AI_MODEL
        : undefined),
    providerCredentials,
  });
  const syntheticRoute = resolveProviderRoute({
    provider: parsed.OPENQAREER_SYNTHETIC_AI_PROVIDER,
    requestedModel:
      parsed.OPENQAREER_SYNTHETIC_AI_MODEL ??
      (parsed.OPENQAREER_SYNTHETIC_AI_PROVIDER === 'openrouter'
        ? 'nvidia/nemotron-3-ultra-550b-a55b:free'
        : undefined),
    providerCredentials,
  });
  const builtRelease =
    typeof __OPENQAREER_RELEASE__ === 'undefined' ? 'local' : __OPENQAREER_RELEASE__;
  const secureCookies = environment.NODE_ENV === 'production';
  const seedAccounts = [
    seedAccount(parsed.OPENQAREER_ADMIN_USERNAME, parsed.OPENQAREER_ADMIN_PASSWORD, 'admin'),
    seedAccount(
      parsed.OPENQAREER_TEST_CANDIDATE_USERNAME,
      parsed.OPENQAREER_TEST_CANDIDATE_PASSWORD,
      'candidate',
    ),
  ].filter((account) => account !== null);
  if (
    new Set(seedAccounts.map((account) => account.username.toLowerCase())).size !==
    seedAccounts.length
  ) {
    throw new Error('seed account usernames must be unique');
  }
  const resendApiKey = parsed.OPENQAREER_RESEND_API_KEY;
  const emailProviderValues = [resendApiKey, parsed.OPENQAREER_ACCOUNT_EMAIL_FROM];
  const hasEmailProviderValue = emailProviderValues.some((value) => value !== undefined);
  const accountEmail = !hasEmailProviderValue
    ? undefined
    : emailProviderValues.every((value) => value !== undefined) && parsed.OPENQAREER_PUBLIC_URL
      ? {
          apiKey: resendApiKey!,
          from: parsed.OPENQAREER_ACCOUNT_EMAIL_FROM!,
          publicBaseUrl: parsed.OPENQAREER_PUBLIC_URL!,
        }
      : (() => {
          throw new Error('complete account email configuration is required');
        })();
  const robokassa = readRobokassaConfig(parsed);
  if (secureCookies && robokassa?.testMode) {
    throw new Error('Robokassa test mode is development-only');
  }
  if (robokassa?.recurringApproved && !accountEmail) {
    throw new Error('complete account email configuration is required for subscription reminders');
  }
  if (secureCookies && parsed.OPENQAREER_TEST_FIXED_CODE) {
    throw new Error('OPENQAREER_TEST_FIXED_CODE is development-only');
  }
  if (secureCookies && parsed.OPENQAREER_EMAIL_VERIFICATION_REQUIRED && !accountEmail) {
    throw new Error('complete account email configuration is required for email verification');
  }
  const desktopTunnelValues = [
    parsed.OPENQAREER_DESKTOP_TUNNEL_SERVER,
    parsed.OPENQAREER_DESKTOP_TUNNEL_PORT,
    parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_USER,
    parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_PRIVATE_KEY_BASE64,
    parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_HOST_KEY_BASE64,
    parsed.OPENQAREER_DESKTOP_TUNNEL_PROXY_USERNAME,
    parsed.OPENQAREER_DESKTOP_TUNNEL_PROXY_PASSWORD,
  ];
  const desktopTunnel = desktopTunnelValues.every((value) => value === undefined)
    ? undefined
    : desktopTunnelValues.every((value) => value !== undefined)
      ? {
          remoteServer: parsed.OPENQAREER_DESKTOP_TUNNEL_SERVER!,
          remotePort: parsed.OPENQAREER_DESKTOP_TUNNEL_PORT!,
          sshUser: parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_USER!,
          sshPrivateKeyBase64: parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_PRIVATE_KEY_BASE64!,
          sshHostKeyBase64: parsed.OPENQAREER_DESKTOP_TUNNEL_SSH_HOST_KEY_BASE64!,
          proxyUsername: parsed.OPENQAREER_DESKTOP_TUNNEL_PROXY_USERNAME!,
          proxyPassword: parsed.OPENQAREER_DESKTOP_TUNNEL_PROXY_PASSWORD!,
          localSocksPort: 10_885,
          localHttpPort: 10_886,
        }
      : (() => {
          throw new Error('complete desktop tunnel configuration is required');
        })();

  return {
    host: parsed.OPENQAREER_HOST,
    port: parsed.OPENQAREER_PORT,
    openAIKey: parsed.OPENQAREER_OPENAI_API_KEY,
    openRouterKey: parsed.OPENQAREER_OPENROUTER_API_KEY,
    hibpApiKey: parsed.OPENQAREER_HIBP_API_KEY,
    exaApiKey: parsed.OPENQAREER_EXA_API_KEY,
    youtubeApiKey: parsed.OPENQAREER_YOUTUBE_API_KEY,
    telegramBotToken: parsed.OPENQAREER_TELEGRAM_BOT_TOKEN,
    telegramOwnerChatId: parsed.OPENQAREER_TELEGRAM_OWNER_CHAT_ID,
    ...(parsed.OPENQAREER_TELEGRAM_WEBHOOK_SECRET
      ? { telegramWebhookSecret: parsed.OPENQAREER_TELEGRAM_WEBHOOK_SECRET }
      : {}),
    ...(parsed.OPENQAREER_SEO_SUMMARY_SNAPSHOT_FILE ? { seoSummarySnapshotFile: parsed.OPENQAREER_SEO_SUMMARY_SNAPSHOT_FILE } : {}),
    ...(parsed.OPENQAREER_PUBLIC_URL ? { publicBaseUrl: parsed.OPENQAREER_PUBLIC_URL } : {}),
    previewToken: parsed.OPENQAREER_PREVIEW_API_TOKEN,
    dataEncryptionKey: parsed.OPENQAREER_DATA_ENCRYPTION_KEY,
    databasePath: parsed.OPENQAREER_DATABASE_PATH,
    applicationArchiveStaleDays: parsed.OPENQAREER_APPLICATION_ARCHIVE_STALE_DAYS,
    matchMode: parsed.OPENQAREER_MATCH_MODE,
    linkedinRuntimeRoot: parsed.OPENQAREER_LINKEDIN_RUNTIME_ROOT,
    model: personalRoute.model,
    personalProvider: personalRoute.provider,
    syntheticProvider: syntheticRoute.provider,
    syntheticModel: syntheticRoute.model,
    syntheticFallbacks: parseProviderQueue(parsed.OPENQAREER_SYNTHETIC_AI_FALLBACK),
    personalFallbacks: parseProviderQueue(parsed.OPENQAREER_PERSONAL_AI_FALLBACK),
    providerCredentials,
    yandexFolderId: environment.OPENQAREER_YANDEX_FOLDER_ID?.trim(),
    staticRoot: parsed.OPENQAREER_STATIC_ROOT ?? dirname(fileURLToPath(moduleUrl)),
    release: builtRelease,
    logLevel: parsed.OPENQAREER_LOG_LEVEL,
    emailMxCheckBypassDomains: parsed.OPENQAREER_MX_CHECK_BYPASS_DOMAINS,
    cabinetB640Usernames: parsed.OPENQAREER_CABINET_B640_USERNAMES,
    emailVerificationRequired: parsed.OPENQAREER_EMAIL_VERIFICATION_REQUIRED,
    interviewRecordingEnabled: parsed.OPENQAREER_INTERVIEW_RECORDING_ENABLED,
    executiveRequestCapacity: parsed.OPENQAREER_EXECUTIVE_REQUEST_CAPACITY,
    emailVerificationFixedCode: parsed.OPENQAREER_TEST_FIXED_CODE,
    secureCookies,
    billingEnforcement: true,
    consultationOnFull: parsed.OPENQAREER_CONSULTATION_ON_FULL,
    allowedOrigins: secureCookies
      ? [
          'https://openqareer.com',
          'tauri://localhost',
          'http://tauri.localhost',
          'https://tauri.localhost',
        ]
      : [
          'http://127.0.0.1:3000',
          'http://localhost:3000',
          'http://127.0.0.1:1420',
          'http://localhost:1420',
          'tauri://localhost',
          'http://tauri.localhost',
          'https://tauri.localhost',
        ],
    seedAccounts,
    providerCatalogStatus: getProviderCatalogStatus(environment),
    cloudflareGateway: readCloudflareGatewayConfig(environment),
    vertex: readVertexConfig(environment),
    accountEmail,
    ...(robokassa ? { robokassa } : {}),
    desktopTunnel,
  };
}

/**
 * `provider:model` через запятую, по порядку приоритета. Идентификаторы
 * моделей сами содержат `:` (`nvidia/nemotron-…:free`), поэтому делим по
 * **первому** двоеточию. Нераспознанный провайдер — ошибка запуска, а не молча
 * пропущенная ступень: владелец должен узнать об опечатке сразу.
 *
 * Одного провайдера можно назвать дважды с разными моделями: очередь состоит
 * из моделей (B183).
 */
export function parseProviderQueue(value: string | undefined): readonly ProviderQueueEntry[] {
  if (!value) return [];
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const separator = entry.indexOf(':');
      const provider = (separator === -1 ? entry : entry.slice(0, separator)).trim();
      const model = separator === -1 ? undefined : entry.slice(separator + 1).trim();
      if (!(PROVIDER_IDS as readonly string[]).includes(provider)) {
        throw new Error(`unknown synthetic fallback provider ${provider}`);
      }
      return { provider: provider as ProviderId, ...(model ? { model } : {}) };
    });
}

function readProviderCredentials(
  environment: NodeJS.ProcessEnv,
): Partial<Record<ProviderId, string>> {
  const gateway = readCloudflareGatewayConfig(environment);
  return Object.fromEntries(
    PROVIDER_IDS.flatMap((provider) => {
      // Решение владельца 2026-09-02: Gemini ходит только через тоннель
      // Cloudflare. Без тоннеля ключ есть, а маршрута нет — честнее считать
      // провайдера ненастроенным, чем настроенным и молча неработающим.
      if (provider === 'gemini' && !gateway) return [];
      const credentialName = modelRegistry[provider].credentialEnvironment[0];
      const credential = environment[credentialName]?.trim();
      return credential ? [[provider, credential]] : [];
    }),
  );
}

function resolveProviderRoute(input: {
  provider: ProviderId;
  requestedModel?: string;
  providerCredentials: Partial<Record<ProviderId, string>>;
}): { provider: ProviderId; model: string } {
  const credential = input.providerCredentials[input.provider];
  if (!credential || credential.length < 20) {
    throw new Error(`credential is required for provider ${input.provider}`);
  }
  const eligibleModels = allowedModels(input.provider);
  const model = input.requestedModel ?? eligibleModels[0]?.id;
  if (!model || !eligibleModels.some((item) => item.id === model)) {
    throw new Error(`model is not allowed for provider ${input.provider}`);
  }
  return { provider: input.provider, model };
}

function seedAccount(
  username: string | undefined,
  password: string | undefined,
  role: 'candidate' | 'admin',
): {
  username: string;
  password: string;
  role: 'candidate' | 'admin';
} | null {
  if (username === undefined && password === undefined) {
    return null;
  }
  if (!username || !password) {
    throw new Error(`both ${role} seed credentials are required`);
  }
  return { username, password, role };
}
