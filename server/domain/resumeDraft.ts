import { z } from 'zod';
import {
  EMAIL_ERROR_TEXT,
  PHONE_ERROR_TEXT,
  getContactPhoneError,
} from '../../shared/contactValidation';
import { mergeLinkedInLanguageLevels } from '../../shared/linkedinProfileV2';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

/** Format the candidate accepted for LinkedIn's remote/on-site/hybrid label. */
export type WorkplaceType = 'on_site' | 'hybrid' | 'remote';

export const RESIDENCE_ORIGINS = ['hh', 'linkedin', 'candidate_entered'] as const;
export interface ResidenceOrigin {
  readonly kind: (typeof RESIDENCE_ORIGINS)[number];
  readonly at: string;
}

export interface ResumeCandidateInput {
  readonly fullName?: string;
  readonly photoUrl?: string;
  /** v2: candidate headline, distinct from any verification-badge text. */
  readonly headline?: string;
  /**
   * v2: a cached-media reference, separate from the manually edited
   * `photoUrl`. Points at `candidate_media` once slice 2 exists; nobody
   * writes it yet.
   */
  readonly photoMediaId?: string;
  /** B666 · p08: фото из последнего импорта LinkedIn — «Взять из LinkedIn» ставит его снова. */
  readonly linkedinPhotoMediaId?: string;
  readonly about?: string;
  /** B541: the imported fact the about text came from (platform and date live on it). */
  readonly aboutMemoryId?: string;
  /** B541: set when the candidate or an accepted consultant edit wrote the text. */
  readonly aboutOrigin?: { readonly kind: 'candidate' | 'consultant'; readonly at: string };
  /** B641: where `contact.location` (the city the candidate lives in) came from. */
  readonly locationOrigin?: ResidenceOrigin;
  readonly contact?: {
    readonly email?: string;
    readonly phone?: string;
    readonly telegram?: string;
    readonly location?: string;
    readonly links?: readonly string[];
    /** v2 */
    readonly linkedinUrl?: string;
  };
}

export interface ResumeExperienceInput {
  readonly id: string;
  readonly chronologyMemoryId: string;
  readonly title?: string;
  readonly employer?: string;
  readonly location?: string;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly current: boolean;
  readonly bulletMemoryIds: readonly string[];
  /** v2: candidate-owned evidence linked as the role description. */
  readonly descriptionMemoryId?: string;
  /** v2 */
  readonly employmentType?: string;
  /** v2 */
  readonly workplaceType?: WorkplaceType;
  /** v2 */
  readonly skills?: readonly string[];
  /** v2: a cached-media reference for the employer logo (slice 2). */
  readonly employerLogoMediaId?: string;
  /** v2: groups several roles held at the same employer. */
  readonly employerGroupKey?: string;
  /** v2: how many people the candidate led in this role; absent means unknown. */
  readonly teamSize?: number;
  /** B801: кандидат не хочет указывать размер команды; вопрос больше не задаётся. */
  readonly teamSizeDeclined?: boolean;
  /**
   * B639: настоящее название компании, если `employer` — маска для LinkedIn («Enterprise Energy IT Services»).
   * Его назвал кандидат; оно опирается на подтверждённый факт `employerNameMemoryId` и идёт в письмо.
   */
  readonly employerRealName?: string;
  readonly employerNameMemoryId?: string;
  /** B639: кандидат ответил, что это настоящее название, и вопрос о компании больше не задаётся. */
  readonly employerMaskKept?: boolean;
}

export interface ResumeCertificationInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly name: string;
  readonly issuer?: string;
  readonly issuedAt?: string;
  readonly expiresAt?: string;
  readonly credentialId?: string;
  readonly url?: string;
}

export interface ResumeProjectInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly name: string;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly current?: boolean;
  readonly description?: string;
  readonly employer?: string;
  readonly url?: string;
  readonly skills?: readonly string[];
}

export type ResumeAchievementKind =
  'honor' | 'publication' | 'patent' | 'organization' | 'volunteering';

export interface ResumeAchievementInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly kind: ResumeAchievementKind;
  readonly title: string;
  readonly issuer?: string;
  readonly role?: string;
  readonly date?: string;
  readonly endDate?: string;
  readonly description?: string;
  readonly url?: string;
}

/**
 * A proposal read from a native source, never written directly to the
 * candidate's work preferences. Owner decision (tickets/B265 §3c): only ever
 * a suggestion the candidate accepts, changes or declines on screen.
 */
export interface ResumeSourceSuggestionsInput {
  readonly openToWork?: {
    readonly roles: readonly string[];
    readonly locations: readonly string[];
    readonly workplaceTypes: readonly WorkplaceType[];
  };
  /** «Обновить из LinkedIn»: a re-imported value that differs from an edited field. */
  readonly profileUpdates?: readonly ResumeProfileUpdateInput[];
}

export interface ResumeProfileUpdateInput {
  readonly platform: 'linkedin' | 'hh';
  readonly section: 'headline' | 'about' | 'experience';
  readonly entryId?: string;
  readonly field: 'headline' | 'about' | 'title';
  readonly proposedText: string;
}

export interface ResumeSkillInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly name: string;
  readonly level?: string;
  readonly status?: string;
  readonly source?: string;
  readonly verifiedAt?: string;
}

export interface ResumeEducationInput {
  readonly id: string;
  readonly evidenceMemoryId: string;
  readonly institution?: string;
  readonly qualification?: string;
  readonly startDate?: string;
  readonly endDate?: string;
  /** v2 */
  readonly description?: string;
}

export interface ResumeCourseInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly name: string;
  readonly provider?: string;
  readonly institution?: string;
  readonly year?: string | number;
  readonly certificateUrl?: string;
}

export interface ResumeTestInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly name: string;
  readonly provider?: string;
  readonly score?: string;
  readonly year?: string | number;
}

export interface ResumeRecommendationInput {
  readonly id: string;
  readonly evidenceMemoryId?: string;
  readonly recommender?: string;
  readonly author?: string;
  readonly organization?: string;
  readonly role?: string;
  readonly position?: string;
  readonly text?: string;
  readonly contact?: string;
  /** v2 */
  readonly relationship?: string;
  /** v2 */
  readonly date?: string;
}

export interface ResumeLanguageInput {
  readonly id: string;
  readonly evidenceMemoryId: string;
  readonly name?: string;
  readonly cefr?: CefrLevel;
  /** The source's own phrase for the level, e.g. LinkedIn's "Full professional
   * proficiency" — shown next to the CEFR the platform inferred from it. */
  readonly sourceLabel?: string;
}

export interface ResumeAdditionalInput {
  readonly citizenship?: string;
  readonly workSchedule?: string;
  readonly relocation?: string;
  readonly driversLicense?: string;
}

/**
 * Candidate-entered resume material. Evidence is never part of the draft: a
 * claim may only enter a document through a confirmed dossier memory id.
 */
export interface ResumeDraft {
  /**
   * Present only on drafts written by v2-aware code. Absent (`undefined`) on
   * every existing v1 draft — reading one must not require a migration.
   */
  readonly schemaVersion?: 2;
  readonly candidate: ResumeCandidateInput;
  readonly targetRole?: string;
  readonly experience: readonly ResumeExperienceInput[];
  readonly skills?: readonly ResumeSkillInput[];
  readonly education: readonly ResumeEducationInput[];
  readonly courses?: readonly ResumeCourseInput[];
  readonly tests?: readonly ResumeTestInput[];
  readonly recommendations?: readonly ResumeRecommendationInput[];
  readonly languages: readonly ResumeLanguageInput[];
  readonly additional?: ResumeAdditionalInput;
  /** v2 */
  readonly certifications?: readonly ResumeCertificationInput[];
  /** v2 */
  readonly projects?: readonly ResumeProjectInput[];
  /** v2 */
  readonly achievements?: readonly ResumeAchievementInput[];
  /** v2: proposed from a native source, not applied until the candidate acts. */
  readonly sourceSuggestions?: ResumeSourceSuggestionsInput;
  /**
   * Conversation facts the candidate declined to put into a workplace (C10).
   * The facts stay in memory; this only stops offering them again.
   */
  readonly declinedFactIds?: readonly string[];
  /**
   * Accepted consultant rewrites of conversation facts into workplace bullets.
   * Each bullet is a new fact that keeps its source facts; the record is what
   * «Отменить правку» undoes and what marks those bullets as the consultant's.
   */
  readonly factRewrites?: readonly ResumeFactRewriteRecord[];
  /**
   * The consultant's proposal the candidate has seen and not decided on yet,
   * kept by the digest of its input: a deploy or another tab shows the same
   * words, and the model is asked again only when the facts or places change.
   */
  readonly factRewriteProposal?: ResumePendingFactRewrite;
  /**
   * B786 (k06): the consultant's rewording of one line already in a place, kept
   * apart from the proposal of new facts; «Применить» puts it in that line's stead.
   */
  readonly factRewordProposal?: ResumePendingFactRewrite;
}

export interface ResumeFactRewriteProposal {
  readonly id: string;
  readonly places: readonly {
    readonly experienceId: string;
    readonly bullets: readonly {
      readonly text: string;
      readonly sourceFactIds: readonly string[];
      /** B786: the line already in the place this bullet takes the place of. */
      readonly replacesMemoryId?: string;
    }[];
  }[];
  /** Facts no bullet uses: fragments, doubts, or facts that fit no workplace. */
  readonly leftOutFactIds: readonly string[];
  readonly sourceFactIds: readonly string[];
}

export interface ResumePendingFactRewrite {
  readonly digest: string;
  readonly proposal: ResumeFactRewriteProposal;
}

export interface ResumeFactRewriteBullet {
  readonly memoryId: string;
  readonly experienceId: string;
  readonly sourceFactIds: readonly string[];
  /** B786: the line this bullet replaced; «Отменить» puts it back. */
  readonly replacedMemoryId?: string;
}

export interface ResumeFactRewriteRecord {
  readonly id: string;
  readonly appliedAt: string;
  readonly bullets: readonly ResumeFactRewriteBullet[];
  /** Facts this rewrite left out and declined: undoing it offers them again. */
  readonly declinedFactIds: readonly string[];
}

/** Bullets one workplace may list: imported ones plus the candidate's own facts (C10). */
export const MAX_BULLETS_PER_PLACE = 80;
const MAX_DECLINED_FACTS = 1_000;
export const MAX_FACT_REWRITES = 50;
export const MAX_REWRITE_BULLETS = 200;

export const EMPTY_RESUME_DRAFT: ResumeDraft = {
  candidate: {},
  experience: [],
  skills: [],
  education: [],
  courses: [],
  tests: [],
  recommendations: [],
  languages: [],
};

const entryIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u);
const memoryIdSchema = z.string().trim().min(1).max(80);
const factRewriteRecordSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    appliedAt: z.string().trim().min(1).max(40),
    bullets: z
      .array(
        z
          .object({
            memoryId: memoryIdSchema,
            experienceId: z.string().trim().min(1).max(120),
            sourceFactIds: z.array(memoryIdSchema).min(1).max(MAX_DECLINED_FACTS),
            replacedMemoryId: memoryIdSchema.optional(),
          })
          .strict(),
      )
      .max(MAX_REWRITE_BULLETS),
    declinedFactIds: z.array(memoryIdSchema).max(MAX_DECLINED_FACTS),
  })
  .strict();
const pendingFactRewriteSchema = z
  .object({
    digest: z.string().trim().min(1).max(128),
    proposal: z
      .object({
        id: z.string().trim().min(1).max(80),
        places: z
          .array(
            z
              .object({
                experienceId: z.string().trim().min(1).max(120),
                bullets: z
                  .array(
                    z
                      .object({
                        text: z.string().trim().min(1).max(400),
                        sourceFactIds: z.array(memoryIdSchema).min(1).max(MAX_DECLINED_FACTS),
                        replacesMemoryId: memoryIdSchema.optional(),
                      })
                      .strict(),
                  )
                  .max(MAX_REWRITE_BULLETS),
              })
              .strict(),
          )
          .max(MAX_REWRITE_BULLETS),
        leftOutFactIds: z.array(memoryIdSchema).max(MAX_DECLINED_FACTS),
        sourceFactIds: z.array(memoryIdSchema).max(MAX_DECLINED_FACTS),
      })
      .strict(),
  })
  .strict();
const chronologyDateSchema = z.string().trim().max(30);
const labelSchema = z.string().trim().max(300);

// Anything outside \t (0x09), \n (0x0A) and \r (0x0D) among the C0/DEL
// controls. About/description paragraphs use \n\n and bullet lines with
// `• `, so those three stay allowed; everything else in that range never
// belongs in candidate-entered text (architecture §1, QA spec case 5).
// eslint-disable-next-line no-control-regex -- detecting control characters is the point of this pattern
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;

function withoutControlCharacters<Schema extends z.ZodString>(schema: Schema) {
  return schema.refine((value) => !CONTROL_CHARACTERS.test(value), {
    message: 'Текст содержит недопустимые управляющие символы.',
  });
}

const longTextSchema = withoutControlCharacters(z.string().trim().max(10_000));
const descriptionSchema = withoutControlCharacters(z.string().trim().max(5_000));
// M4 hardening: a resume URL is only ever rendered as an outbound link, so it
// must be https — javascript:/data:/http: schemes never reach the browser.
const urlSchema = z
  .string()
  .trim()
  .max(2_000)
  .refine(
    (value) => {
      try {
        return new URL(value).protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Ссылка должна начинаться с https://.' },
  );
const workplaceTypeSchema = z.enum(['on_site', 'hybrid', 'remote']);
const skillListSchema = z.array(labelSchema).max(50);
const mediaIdSchema = z.string().trim().min(1).max(80);

export const resumeDraftSchema = z
  .object({
    schemaVersion: z.literal(2).optional(),
    candidate: z
      .object({
        fullName: labelSchema.optional(),
        photoUrl: urlSchema.optional(),
        headline: labelSchema.optional(),
        photoMediaId: mediaIdSchema.optional(),
        linkedinPhotoMediaId: mediaIdSchema.optional(),
        about: longTextSchema.optional(),
        aboutMemoryId: z.string().trim().min(1).max(200).optional(),
        aboutOrigin: z
          .object({ kind: z.enum(['candidate', 'consultant']), at: z.string().datetime() })
          .strict()
          .optional(),
        locationOrigin: z
          .object({ kind: z.enum(RESIDENCE_ORIGINS), at: z.string().datetime() })
          .strict()
          .optional(),
        contact: z
          .object({
            email: z.string().trim().email(EMAIL_ERROR_TEXT).max(320).optional(),
            phone: z
              .string()
              .trim()
              .max(60)
              .refine((value) => getContactPhoneError(value) === null, PHONE_ERROR_TEXT)
              .optional(),
            telegram: z.string().trim().max(100).optional(),
            location: labelSchema.optional(),
            links: z.array(z.string().trim().max(500)).max(20).default([]),
            linkedinUrl: urlSchema.optional(),
          })
          .strict()
          .default({ links: [] }),
      })
      .strict()
      .default({ contact: { links: [] } }),
    targetRole: labelSchema.optional(),
    experience: z
      .array(
        z
          .object({
            id: entryIdSchema,
            chronologyMemoryId: memoryIdSchema,
            title: labelSchema.optional(),
            employer: labelSchema.optional(),
            location: labelSchema.optional(),
            startDate: chronologyDateSchema.optional(),
            endDate: chronologyDateSchema.optional(),
            current: z.boolean(),
            // 80: conversation facts join the imported bullets of one place (C10).
            bulletMemoryIds: z.array(memoryIdSchema).max(MAX_BULLETS_PER_PLACE),
            descriptionMemoryId: memoryIdSchema.optional(),
            employmentType: labelSchema.optional(),
            workplaceType: workplaceTypeSchema.optional(),
            skills: skillListSchema.optional(),
            employerLogoMediaId: mediaIdSchema.optional(),
            employerGroupKey: labelSchema.optional(),
            teamSize: z.number().int().min(1).max(100_000).optional(),
            teamSizeDeclined: z.boolean().optional(),
            employerRealName: labelSchema.optional(),
            employerNameMemoryId: memoryIdSchema.optional(),
            employerMaskKept: z.boolean().optional(),
          })
          .strict(),
      )
      .max(50)
      .default([]),
    skills: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            name: labelSchema,
            level: labelSchema.optional(),
            status: labelSchema.optional(),
            source: labelSchema.optional(),
            verifiedAt: chronologyDateSchema.optional(),
          })
          .strict(),
      )
      .max(100)
      .optional()
      .default([]),
    education: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema,
            institution: labelSchema.optional(),
            qualification: labelSchema.optional(),
            startDate: chronologyDateSchema.optional(),
            endDate: chronologyDateSchema.optional(),
            description: descriptionSchema.optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    courses: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            name: labelSchema,
            provider: labelSchema.optional(),
            institution: labelSchema.optional(),
            year: z.union([chronologyDateSchema, z.number()]).optional(),
            certificateUrl: urlSchema.optional(),
          })
          .strict(),
      )
      .max(50)
      .optional()
      .default([]),
    tests: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            name: labelSchema,
            provider: labelSchema.optional(),
            score: labelSchema.optional(),
            year: z.union([chronologyDateSchema, z.number()]).optional(),
          })
          .strict(),
      )
      .max(50)
      .optional()
      .default([]),
    recommendations: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            recommender: labelSchema.optional(),
            author: labelSchema.optional(),
            organization: labelSchema.optional(),
            role: labelSchema.optional(),
            position: labelSchema.optional(),
            text: longTextSchema.optional(),
            contact: labelSchema.optional(),
            relationship: labelSchema.optional(),
            date: chronologyDateSchema.optional(),
          })
          .strict(),
      )
      .max(50)
      .optional()
      .default([]),
    languages: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema,
            name: labelSchema.optional(),
            cefr: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']).optional(),
            sourceLabel: labelSchema.optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    additional: z
      .object({
        citizenship: labelSchema.optional(),
        workSchedule: labelSchema.optional(),
        relocation: labelSchema.optional(),
        driversLicense: labelSchema.optional(),
      })
      .strict()
      .optional(),
    certifications: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            name: labelSchema,
            issuer: labelSchema.optional(),
            issuedAt: chronologyDateSchema.optional(),
            expiresAt: chronologyDateSchema.optional(),
            credentialId: labelSchema.optional(),
            url: urlSchema.optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    projects: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            name: labelSchema,
            startDate: chronologyDateSchema.optional(),
            endDate: chronologyDateSchema.optional(),
            current: z.boolean().optional(),
            description: descriptionSchema.optional(),
            employer: labelSchema.optional(),
            url: urlSchema.optional(),
            skills: skillListSchema.optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    achievements: z
      .array(
        z
          .object({
            id: entryIdSchema,
            evidenceMemoryId: memoryIdSchema.optional(),
            kind: z.enum(['honor', 'publication', 'patent', 'organization', 'volunteering']),
            title: labelSchema,
            issuer: labelSchema.optional(),
            role: labelSchema.optional(),
            date: chronologyDateSchema.optional(),
            endDate: chronologyDateSchema.optional(),
            description: descriptionSchema.optional(),
            url: urlSchema.optional(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
    // Owner decision (ticket §3c): a native source's open-to-work signal is
    // only ever a proposal. It is sealed with the draft; accepting it goes
    // through the existing work-preferences route, never written here.
    sourceSuggestions: z
      .object({
        openToWork: z
          .object({
            roles: z.array(labelSchema).max(20),
            locations: z.array(labelSchema).max(20),
            workplaceTypes: z.array(workplaceTypeSchema).max(3),
          })
          .strict()
          .optional(),
        profileUpdates: z
          .array(
            z
              .object({
                platform: z.enum(['linkedin', 'hh']),
                section: z.enum(['headline', 'about', 'experience']),
                entryId: entryIdSchema.optional(),
                field: z.enum(['headline', 'about', 'title']),
                proposedText: longTextSchema,
              })
              .strict(),
          )
          .max(100)
          .optional(),
      })
      .strict()
      .optional(),
    declinedFactIds: z.array(memoryIdSchema).max(MAX_DECLINED_FACTS).optional(),
    factRewrites: z.array(factRewriteRecordSchema).max(MAX_FACT_REWRITES).optional(),
    factRewriteProposal: pendingFactRewriteSchema.optional(),
    factRewordProposal: pendingFactRewriteSchema.optional(),
  })
  .strict()
  .transform((draft) => ({
    ...draft,
    languages: mergeLinkedInLanguageLevels(draft.languages),
  }));
