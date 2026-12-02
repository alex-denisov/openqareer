import { CONSULTANT_REPLY_ACTIONS } from '../../shared/consultantReply';
import {
  adaptationStageSchema,
  adaptationTaskSuggestionSchema,
  adaptationContextSchema,
} from '../../shared/adaptationCoach';
import { z } from 'zod';
import type { DialogSummary } from './coachDialogSummary';
import { PROFILE_ITEM_SECTIONS } from '../../shared/profileItemRevision';
import { RESUME_REVISION_JSON_SCHEMA, resumeRevisionProposalSchema } from './resumeRevisionSchema';

export {
  RESUME_REVISION_JSON_SCHEMA,
  experienceRevisionTextIsValid,
  resumeExperienceDateTextSchema,
  resumeRevisionProposalSchema,
} from './resumeRevisionSchema';
import { MAX_BULLETS_PER_PLACE } from './resumeDraft';

const COACH_PHASES = [
  'discovery',
  'evidence',
  'role',
  'market',
  'resume',
  'targeting',
  'interview',
] as const;

export const COACH_TURN_STAGES = [
  'today',
  'profile',
  'career',
  'vacancies',
  'responses',
  'interviews',
  'diary',
] as const;

const MEMORY_KINDS = ['fact', 'preference', 'hypothesis', 'open-question'] as const;

const MEMORY_CONFIDENCE = [
  'candidate-confirmed',
  'candidate-reported',
  'coach-hypothesis',
] as const;

export const DOSSIER_DOMAINS = [
  'responsibility',
  'outcome',
  'skill',
  'preference',
  'constraint',
  'gap',
  'role-evidence',
  'other',
] as const;

const CAREER_ROLES = ['career_consultant', 'career_strategist', 'career_expert'] as const;

const CAREER_ACTION_KINDS = [
  'resume.draft',
  'resume.revise',
  'vacancies.search',
  'vacancies.local_query',
  'company.evaluate',
  'market.evaluate',
  'cover_letter.draft',
  'application.prepare',
  'application.submit',
  'outreach.prepare',
  'outreach.send',
  'connection.request',
  'career.role.add',
  'career.role.remove',
  'career.conditions.update',
] as const;

/** Изменения «Карьеры», которые консультант предлагает, а кандидат подтверждает (26.10). */
export const CAREER_CHANGE_KINDS = [
  'career.role.add',
  'career.role.remove',
  'career.conditions.update',
] as const;

export const CAREER_CHANGE_FORMATS = ['office', 'hybrid', 'remote'] as const;

export const careerChangeSchema = z
  .object({
    roleTitle: z.string().trim().min(2).max(200).nullable(),
    locations: z.array(z.string().trim().min(2).max(120)).min(1).max(20).nullable(),
    salaryFloorRubles: z.number().int().min(1).max(100_000_000).nullable(),
    formats: z.array(z.enum(CAREER_CHANGE_FORMATS)).min(1).max(3).nullable(),
    relocation: z.boolean().nullable(),
    stopCompanies: z.array(z.string().trim().min(1).max(200)).min(1).max(20).nullable(),
  })
  .strict();

export type CareerChange = z.infer<typeof careerChangeSchema>;

function isCareerChangeKind(kind: string): boolean {
  return (CAREER_CHANGE_KINDS as readonly string[]).includes(kind);
}

function careerChangeIssue(kind: string, change: CareerChange | null | undefined): string | null {
  if (!isCareerChangeKind(kind))
    return change ? 'only career.* proposals carry a careerChange' : null;
  if (!change) return 'career.* proposals need a careerChange';
  if (kind === 'career.conditions.update') {
    const { roleTitle, ...conditions } = change;
    if (roleTitle) return 'conditions updates do not name a role';
    return Object.values(conditions).some((value) => value !== null)
      ? null
      : 'conditions updates need at least one changed condition';
  }
  const otherFields = [
    change.locations,
    change.salaryFloorRubles,
    change.formats,
    change.relocation,
    change.stopCompanies,
  ];
  if (!change.roleTitle) return 'role changes need a roleTitle';
  return otherFields.every((value) => value === null) ? null : 'role changes carry only roleTitle';
}

export const careerActionProposalSchema = z
  .object({
    kind: z.enum(CAREER_ACTION_KINDS),
    objective: z.string().trim().min(1).max(1_000),
    evidenceRefs: z.array(z.string().min(1).max(80)).min(1).max(100),
    acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
    expectedSignal: z.string().trim().min(1).max(1_000),
    measureAfter: z.string().date(),
    risk: z.enum(['read_only', 'candidate_data_write', 'external_side_effect']),
    resumeRevision: resumeRevisionProposalSchema.nullable().optional(),
    careerChange: careerChangeSchema.nullable().optional(),
  })
  .superRefine((proposal, context) => {
    const changeIssue = careerChangeIssue(proposal.kind, proposal.careerChange);
    if (changeIssue) context.addIssue({ code: z.ZodIssueCode.custom, message: changeIssue });
    if (proposal.kind === 'resume.revise' && !proposal.resumeRevision) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'resume.revise needs a concrete profile target',
      });
    }
    if (proposal.kind !== 'resume.revise' && proposal.resumeRevision) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'only resume.revise has a profile target',
      });
    }
  });

/** Bounds of the list-section items the consultant reads. */
export const PROFILE_ITEM_CONTEXT_MAX = 120;
export const PROFILE_ITEM_CONTEXT_TEXT_MAX = 800;

const resumeContextSchema = z
  .object({
    headline: z.string().nullable(),
    about: z.string().nullable(),
    experiences: z
      .array(
        z
          .object({
            id: z.string().min(1).max(80),
            title: z.string().nullable(),
            employer: z.string().nullable(),
            startDate: z.string().nullable().optional(),
            endDate: z.string().nullable().optional(),
            current: z.boolean().optional(),
            teamSize: z.number().int().positive().nullable().optional(),
            teamSizeDeclined: z.boolean().optional(),
            descriptionMemoryId: z.string().min(1).max(80).nullable().optional(),
            bulletMemoryIds: z.array(z.string().min(1).max(80)).max(MAX_BULLETS_PER_PLACE),
          })
          .strict(),
      )
      .max(50),
    // Every other editable list section, item by item, for item revisions (01.11).
    profileItems: z
      .array(
        z
          .object({
            section: z.enum(PROFILE_ITEM_SECTIONS),
            id: z.string().min(1).max(80),
            fields: z.record(z.string(), z.string().max(PROFILE_ITEM_CONTEXT_TEXT_MAX)),
          })
          .strict(),
      )
      .max(PROFILE_ITEM_CONTEXT_MAX)
      .optional(),
  })
  .strict();

const careerTrackSchema = z.object({
  objective: z.string().trim().min(1).max(1_000),
  alternatives: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(300),
        reason: z.string().trim().min(1).max(1_000),
        evidenceRefs: z.array(z.string().min(1).max(80)).max(100),
        unknowns: z.array(z.string().trim().min(1).max(300)).max(20),
      }),
    )
    .min(1)
    .max(3),
  milestones: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(500),
        expectedSignal: z.string().trim().min(1).max(1_000),
        measureAfter: z.string().date(),
        successCriterion: z.string().trim().min(1).max(1_000),
      }),
    )
    .min(1)
    .max(12),
});

const coachMessageSchema = z.object({
  id: z.string().min(1).max(80),
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(8_000),
});

const marketObservationSchema = z.object({
  ref: z.string().regex(/^market:hh:[A-Za-z0-9_-]{1,128}$/u),
  source: z.literal('hh'),
  title: z.string().trim().min(1).max(500),
  company: z.string().trim().min(1).max(500),
  location: z.string().trim().min(1).max(500),
  sourceUrl: z.string().url().max(2_048),
  observedAt: z.string().datetime(),
});

const knowledgeContextSchema = z.object({
  // `source` tells the model whether a fact still awaits the candidate's
  // review (fresh import) or was already confirmed/corrected by them — the
  // model treats both as known and must not ask about them again, but keeps
  // imported facts flagged as unverified in its own reasoning (B266).
  confirmedFacts: z
    .array(
      z.object({
        // Imported facts carry `imp…` ids, confirmed ones UUIDs (B266).
        ref: z.string().regex(/^memory:[A-Za-z0-9_-]{1,120}$/u),
        kind: z.enum(MEMORY_KINDS),
        domain: z.enum(DOSSIER_DOMAINS),
        statement: z.string().trim().min(1).max(1_000),
        sourceRefs: z.array(z.string().min(1).max(80)).max(20),
        sensitive: z.boolean(),
        source: z.enum(['imported', 'confirmed']).default('confirmed'),
      }),
    )
    .max(40),
  documents: z
    .array(
      z.object({
        ref: z.string().regex(/^document:[0-9a-f-]{36}$/u),
        kind: z.enum([
          'resume',
          'cover_letter',
          'certificate',
          'portfolio',
          'profile_export',
          'other',
        ]),
        fileName: z.string().trim().min(1).max(240),
        version: z.number().int().positive(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/u),
        excerpt: z.string().trim().min(1).max(6_000),
      }),
    )
    .max(2),
  openQuestions: z
    .array(
      z.object({
        ref: z.string().regex(/^memory:[0-9a-f-]{36}$/u),
        statement: z.string().trim().min(1).max(1_000),
        sourceRefs: z.array(z.string().min(1).max(80)).max(20),
      }),
    )
    .max(12),
  // B511 Д6: истории кандидата видны модели; экран письма предлагает из них фразу.
  starStories: z
    .array(
      z.object({
        ref: z.string().regex(/^star:[^\s]{1,160}$/u),
        title: z.string().trim().min(1).max(160),
        situation: z.string().max(600),
        task: z.string().max(600),
        action: z.string().max(600),
        result: z.string().max(600),
        confirmed: z.boolean(),
        topicMatch: z.boolean(),
      }),
    )
    .max(6)
    .optional(),
  otherStoryTitles: z.array(z.string().trim().min(1).max(160)).max(30).optional(),
  consultantHistory: z
    .object({
      summaries: z
        .array(
          z.object({
            ref: z.string().min(1).max(120),
            stage: z.enum(COACH_TURN_STAGES),
            createdAt: z.string().datetime(),
            summary: z.string().trim().min(1).max(2_000),
          }),
        )
        .max(6),
      messageSnippets: z
        .array(
          z.object({
            ref: z.string().min(1).max(120),
            stage: z.enum(COACH_TURN_STAGES),
            role: z.enum(['user', 'assistant']),
            createdAt: z.string().datetime(),
            content: z.string().trim().min(1).max(800),
          }),
        )
        .max(5),
    })
    .optional(),
});

const selectionGroupsSchema = z
  .array(
    z
      .object({
        label: z.string().max(200),
        count: z.number().int().min(1),
        vacancies: z.array(z.string().max(402)).max(20),
      })
      .strict(),
  )
  .max(20);

/** B735: счёт строк подборки по месту, стране и формату; без данных — «неизвестно». */
const selectionSummarySchema = z
  .object({
    shown: z.number().int().min(0).max(20),
    byPlace: selectionGroupsSchema,
    byCountry: selectionGroupsSchema,
    byFormat: selectionGroupsSchema,
  })
  .strict();

export const coachTurnInputSchema = z.object({
  candidateReference: z.string().min(8).max(80),
  /** Беседа хода: по ней OpenRouter-хост закрепляется ради кэша префикса; в модель не уходит. */
  conversationId: z.string().min(1).max(80).optional(),
  dataClass: z.enum(['synthetic', 'personal']).default('personal'),
  locale: z.enum(['ru-RU', 'en-US']).default('ru-RU'),
  phase: z.enum(COACH_PHASES).default('discovery'),
  internalPurpose: z.enum(['consultant-summary', 'structured-stage', 'dialog-summary']).optional(),
  /** B579: ход на Free идёт по цепочке `coachFree` (glm-5.3-flash). */
  modelTier: z.enum(['free']).optional(),
  resumeContext: resumeContextSchema.optional(),
  /** Текущие роли и условия «Карьеры»: консультант предлагает их изменить (26.10). */
  careerContext: z
    .object({
      roles: z.array(z.string().trim().min(1).max(200)).max(20),
      locations: z.array(z.string().trim().min(1).max(120)).max(20),
      salaryFloorRubles: z.number().nullable(),
      formats: z.array(z.enum(CAREER_CHANGE_FORMATS)).max(3),
      relocation: z.boolean(),
      stopCompanies: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
      /** B735: подборка кандидата — первые 20 строк его списка и их общее число. */
      selection: z
        .object({
          total: z.number().int().min(0),
          summary: selectionSummarySchema,
          rows: z
            .array(
              z
                .object({
                  title: z.string().max(200),
                  company: z.string().max(200).nullable(),
                  location: z.string().max(200).nullable(),
                  country: z.string().max(120).nullable(),
                  format: z.string().max(120).nullable(),
                  salary: z.string().max(120).nullable(),
                  fitPercent: z.number().min(0).max(100).nullable(),
                })
                .strict(),
            )
            .max(20),
        })
        .strict()
        .optional(),
    })
    .strict()
    .optional(),
  stageContext: z.string().trim().max(10_000).optional(),
  rejectedProposals: z.array(z.string().trim().max(500)).max(50).optional(),
  messages: z.array(coachMessageSchema).min(1).max(30),
  knowledgeContext: knowledgeContextSchema.optional(),
  marketObservations: z.array(marketObservationSchema).max(20).optional(),
  activeRole: z.enum(CAREER_ROLES).optional(),
  priorRoleContributions: z
    .array(
      z.object({
        role: z.enum(CAREER_ROLES),
        summary: z.string().trim().min(1).max(6_000),
        evidenceRefs: z.array(z.string().min(1).max(80)).max(100),
        unknowns: z.array(z.string().trim().min(1).max(300)).max(20),
      }),
    )
    .max(2)
    .optional(),
});

const memoryCandidateSchema = z.object({
  kind: z.enum(MEMORY_KINDS),
  domain: z.enum(DOSSIER_DOMAINS).default('other'),
  statement: z.string().trim().min(1).max(1_000),
  confidence: z.enum(MEMORY_CONFIDENCE),
  sourceMessageIds: z.array(z.string().min(1).max(80)).max(20),
  sensitive: z.boolean(),
});

function normalizeQuickReplies(value: unknown): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const candidate of Array.isArray(value) ? value : []) {
    if (typeof candidate !== 'string') continue;
    const reply = candidate.replace(/\s+/gu, ' ').trim().slice(0, 40).trim();
    if (
      reply.length < 2 ||
      /[\p{Extended_Pictographic}\uFE0F]/u.test(reply) ||
      /\d/u.test(reply) ||
      /[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu.test(reply)
    ) {
      continue;
    }
    const key = reply.toLocaleLowerCase('ru-RU');
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(reply);
    if (normalized.length === 3) break;
  }

  return normalized;
}

export const coachTurnResultSchema = z.object({
  adaptationTask: adaptationTaskSuggestionSchema.nullable().optional(),
  adaptationContext: adaptationContextSchema.optional(),
  // Server-owned context labels may add at most 603 characters to a model's 6000-character answer.
  message: z.string().trim().min(1).max(6_700),
  phase: z.enum(COACH_PHASES),
  memoryCandidates: z.array(memoryCandidateSchema).max(20),
  nextQuestion: z.string().trim().min(1).max(1_000).nullable(),
  completeness: z.object({
    known: z.array(z.string().trim().min(1).max(300)).max(20),
    unknown: z.array(z.string().trim().min(1).max(300)).max(20),
  }),
  safety: z.object({
    needsHuman: z.boolean(),
    reason: z.string().trim().min(1).max(500).nullable(),
  }),
  careerTrack: careerTrackSchema.nullable().default(null),
  quickReplies: z
    .preprocess(normalizeQuickReplies, z.array(z.string().min(2).max(40)).max(3))
    .optional(),
  actionProposals: z.array(careerActionProposalSchema).max(20).default([]),
  /**
   * B745: раздел кабинета, где делается совет консультанта; кнопку под репликой
   * подписывает сервер из своего словаря. Прежние ходы без поля читаются как раньше.
   */
  nextSection: z.enum(CONSULTANT_REPLY_ACTIONS).nullable().optional(),
  /** 28.10: the consultant answered first; the expert/strategist analysis is `pending` until merged in. */
  analysis: z.enum(['pending', 'ready', 'failed']).optional(),
  /** When the background analysis started; a stale `pending` is read as failed (28.10). */
  analysisStartedAt: z.string().datetime().optional(),
  intelligence: z
    .object({
      orchestrationRevision: z.string().min(1).max(80),
      roleCoverage: z
        .array(z.enum(['career_consultant', 'career_strategist', 'career_expert']))
        .min(1)
        .max(3),
      roleContributions: z
        .array(
          z.object({
            role: z.enum(['career_consultant', 'career_strategist', 'career_expert']),
            summary: z.string().trim().min(1).max(6_000),
            evidenceRefs: z.array(z.string().min(1).max(80)).max(100),
            unknowns: z.array(z.string().trim().min(1).max(300)).max(20),
            provider: z.string().min(1).max(40),
            model: z.string().min(1).max(200),
            promptRevision: z.string().min(1).max(80),
            usage: z.object({
              inputTokens: z.number().int().nonnegative(),
              outputTokens: z.number().int().nonnegative(),
              totalTokens: z.number().int().nonnegative(),
            }),
          }),
        )
        .min(1)
        .max(3),
      evidenceCoverage: z.number().min(0).max(1),
      unsupportedClaimCount: z.number().int().nonnegative(),
      marketEvidence: z
        .object({
          source: z.literal('hh'),
          observationCount: z.number().int().positive().max(20),
          observedAt: z.string().datetime(),
        })
        .nullable()
        .optional(),
    })
    .optional(),
});

/** B796: карточка правки факта с «Применить», которая встанет под репликой. */
export interface CorrectionCard {
  readonly place: string;
  readonly from: string;
  readonly to: string;
}
export type CoachTurnInput = z.infer<typeof coachTurnInputSchema> & {
  /** Считает сервер перед вызовом модели; в схеме входа этого поля нет. */
  readonly correctionCards?: readonly CorrectionCard[];
  /** Скользящая сводка беседы вместо реплик, не вошедших в окно; считает сервер, в схеме входа её нет. */
  readonly dialogSummary?: DialogSummary;
  /** B786: готовая правка резюме K6, которая встанет под репликой; `place` пусто — место выберет правка. */
  readonly resumeEditCard?: { readonly place: string };
};
export type ResumeRevisionProposal = z.infer<typeof resumeRevisionProposalSchema>;
// The provider limit stays unchanged; only stored server-labeled replies have extra headroom.
export const coachProviderTurnResultSchema = coachTurnResultSchema.extend({
  message: z.string().trim().min(1).max(6_000),
});
export type CoachTurnResult = z.infer<typeof coachTurnResultSchema>;
export type CoachMessage = z.infer<typeof coachMessageSchema>;
export type MemoryCandidate = z.infer<typeof memoryCandidateSchema>;
export type CoachPhase = (typeof COACH_PHASES)[number];
export type CareerRole = (typeof CAREER_ROLES)[number];
export type CareerActionProposal = z.infer<typeof careerActionProposalSchema>;
export type MarketObservation = z.infer<typeof marketObservationSchema>;

export const coachTurnStageSchema = z.enum(COACH_TURN_STAGES);
export type CoachTurnStage = (typeof COACH_TURN_STAGES)[number];

export const coachTurnSubjectSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('adaptation'),
      id: z.string().trim().min(1).max(200),
      planId: z.string().trim().min(1).max(200),
      adaptationStage: adaptationStageSchema,
    })
    .strict(),
  z.object({
    kind: z.enum(['vacancy', 'application', 'interview', 'company']),
    id: z.string().trim().min(1).max(200),
  }),
]);
export type CoachTurnSubject = z.infer<typeof coachTurnSubjectSchema>;

export const STAGE_TO_PHASE: Record<CoachTurnStage, CoachPhase> = {
  today: 'discovery',
  profile: 'resume',
  career: 'role',
  vacancies: 'market',
  responses: 'targeting',
  interviews: 'interview',
  diary: 'discovery',
};

export const COACH_TURN_JSON_SCHEMA = {
  type: 'object',
  properties: {
    message: { type: 'string', minLength: 1, maxLength: 6_000 },
    phase: { type: 'string', enum: COACH_PHASES },
    memoryCandidates: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: MEMORY_KINDS },
          domain: { type: 'string', enum: DOSSIER_DOMAINS },
          statement: { type: 'string', minLength: 1, maxLength: 1_000 },
          confidence: { type: 'string', enum: MEMORY_CONFIDENCE },
          sourceMessageIds: {
            type: 'array',
            maxItems: 20,
            items: { type: 'string', minLength: 1, maxLength: 80 },
          },
          sensitive: { type: 'boolean' },
        },
        required: ['kind', 'domain', 'statement', 'confidence', 'sourceMessageIds', 'sensitive'],
        additionalProperties: false,
      },
    },
    nextQuestion: {
      anyOf: [{ type: 'string', minLength: 1, maxLength: 1_000 }, { type: 'null' }],
    },
    completeness: {
      type: 'object',
      properties: {
        known: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 300 },
        },
        unknown: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 300 },
        },
      },
      required: ['known', 'unknown'],
      additionalProperties: false,
    },
    safety: {
      type: 'object',
      properties: {
        needsHuman: { type: 'boolean' },
        reason: {
          anyOf: [{ type: 'string', minLength: 1, maxLength: 500 }, { type: 'null' }],
        },
      },
      required: ['needsHuman', 'reason'],
      additionalProperties: false,
    },
    careerTrack: {
      anyOf: [
        {
          type: 'object',
          properties: {
            objective: { type: 'string', minLength: 1, maxLength: 1_000 },
            alternatives: {
              type: 'array',
              minItems: 1,
              maxItems: 3,
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', minLength: 1, maxLength: 300 },
                  reason: { type: 'string', minLength: 1, maxLength: 1_000 },
                  evidenceRefs: {
                    type: 'array',
                    maxItems: 100,
                    items: { type: 'string', minLength: 1, maxLength: 80 },
                  },
                  unknowns: {
                    type: 'array',
                    maxItems: 20,
                    items: { type: 'string', minLength: 1, maxLength: 300 },
                  },
                },
                required: ['label', 'reason', 'evidenceRefs', 'unknowns'],
                additionalProperties: false,
              },
            },
            milestones: {
              type: 'array',
              minItems: 1,
              maxItems: 12,
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string', minLength: 1, maxLength: 500 },
                  expectedSignal: { type: 'string', minLength: 1, maxLength: 1_000 },
                  measureAfter: {
                    type: 'string',
                    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
                  },
                  successCriterion: { type: 'string', minLength: 1, maxLength: 1_000 },
                },
                required: ['label', 'expectedSignal', 'measureAfter', 'successCriterion'],
                additionalProperties: false,
              },
            },
          },
          required: ['objective', 'alternatives', 'milestones'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
    },
    adaptationTask: {
      anyOf: [
        {
          type: 'object',
          properties: {
            targetTaskId: {
              anyOf: [{ type: 'string', minLength: 1, maxLength: 80 }, { type: 'null' }],
            },
            title: { type: 'string', minLength: 1, maxLength: 200 },
            description: { type: 'string', maxLength: 1500 },
            dueDate: {
              anyOf: [{ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, { type: 'null' }],
            },
          },
          required: ['targetTaskId', 'title', 'description', 'dueDate'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
    },
    quickReplies: {
      type: 'array',
      maxItems: 3,
      items: { type: 'string', minLength: 2, maxLength: 40 },
    },
    nextSection: {
      anyOf: [{ type: 'string', enum: CONSULTANT_REPLY_ACTIONS }, { type: 'null' }],
    },
    actionProposals: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: CAREER_ACTION_KINDS },
          objective: { type: 'string', minLength: 1, maxLength: 1_000 },
          evidenceRefs: {
            type: 'array',
            minItems: 1,
            maxItems: 100,
            items: { type: 'string', minLength: 1, maxLength: 80 },
          },
          acceptanceCriteria: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: { type: 'string', minLength: 1, maxLength: 500 },
          },
          expectedSignal: { type: 'string', minLength: 1, maxLength: 1_000 },
          measureAfter: {
            type: 'string',
            pattern: '^\\d{4}-\\d{2}-\\d{2}$',
          },
          risk: {
            type: 'string',
            enum: ['read_only', 'candidate_data_write', 'external_side_effect'],
          },
          resumeRevision: RESUME_REVISION_JSON_SCHEMA,
          careerChange: {
            anyOf: [
              {
                type: 'object',
                properties: {
                  roleTitle: {
                    anyOf: [{ type: 'string', minLength: 2, maxLength: 200 }, { type: 'null' }],
                  },
                  locations: {
                    anyOf: [
                      {
                        type: 'array',
                        minItems: 1,
                        maxItems: 20,
                        items: { type: 'string', minLength: 2, maxLength: 120 },
                      },
                      { type: 'null' },
                    ],
                  },
                  salaryFloorRubles: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }] },
                  formats: {
                    anyOf: [
                      {
                        type: 'array',
                        minItems: 1,
                        maxItems: 3,
                        items: { type: 'string', enum: [...CAREER_CHANGE_FORMATS] },
                      },
                      { type: 'null' },
                    ],
                  },
                  relocation: { anyOf: [{ type: 'boolean' }, { type: 'null' }] },
                  stopCompanies: {
                    anyOf: [
                      {
                        type: 'array',
                        minItems: 1,
                        maxItems: 20,
                        items: { type: 'string', minLength: 1, maxLength: 200 },
                      },
                      { type: 'null' },
                    ],
                  },
                },
                required: [
                  'roleTitle',
                  'locations',
                  'salaryFloorRubles',
                  'formats',
                  'relocation',
                  'stopCompanies',
                ],
                additionalProperties: false,
              },
              { type: 'null' },
            ],
          },
        },
        required: [
          'kind',
          'objective',
          'evidenceRefs',
          'acceptanceCriteria',
          'expectedSignal',
          'measureAfter',
          'risk',
          'resumeRevision',
          'careerChange',
        ],
        additionalProperties: false,
      },
    },
  },
  required: [
    'message',
    'phase',
    'memoryCandidates',
    'nextQuestion',
    'completeness',
    'safety',
    'careerTrack',
    'actionProposals',
    'quickReplies',
    'nextSection',
    'adaptationTask',
  ],
  additionalProperties: false,
} as const;
