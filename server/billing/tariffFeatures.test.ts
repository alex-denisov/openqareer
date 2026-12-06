import { describe, expect, it } from 'vitest';
import {
  TARIFF_FEATURES,
  TARIFF_FEATURE_IDS,
  featureAllowedOnPlan,
  featureForRoute,
  featureLockedMessage,
  type FeaturePlanId,
} from './tariffFeatures';

const PLANS: readonly FeaturePlanId[] = ['free', 'basic', 'pro', 'max'];

/** Сетка публичной страницы тарифов (COMPARE_ROWS): Free / Standard / Pro / Max. */
const LANDING: Readonly<Record<(typeof TARIFF_FEATURE_IDS)[number], readonly boolean[]>> = {
  company_connections: [false, true, true, true],
  adaptation: [false, true, true, true],
  career_goals_kpi: [false, true, true, true],
  interview_questions: [false, false, true, true],
  skill_checks: [false, false, true, true],
  interview_debrief: [false, false, false, true],
  offer_negotiation: [false, false, false, true],
  linkedin_management: [false, false, false, true],
};

describe('tariff feature table (B836)', () => {
  it.each(TARIFF_FEATURE_IDS)('%s opens on the same plans as the public grid', (feature) => {
    expect(PLANS.map((plan) => featureAllowedOnPlan(feature, plan))).toEqual(LANDING[feature]);
  });

  it('maps route patterns to features and leaves open routes alone', () => {
    expect(featureForRoute('/api/v1/candidate/role-skill-assessments/:runId/retry')).toBe(
      'skill_checks',
    );
    expect(featureForRoute('/api/v1/candidate/b640/contact-messages/:id/approve')).toBe(
      'company_connections',
    );
    expect(featureForRoute('/api/v1/candidate/applications/:id/interviews/:iid/recordings')).toBe(
      'interview_debrief',
    );
    expect(featureForRoute('/api/v1/candidate/dictations')).toBeNull();
    expect(featureForRoute('/api/v1/candidate/recordings/:recordingId/segments')).toBeNull();
    expect(featureForRoute('/api/v1/candidate/b640/linkedin/queue')).toBe('linkedin_management');
    expect(featureForRoute('/api/v1/coach/adaptation-proposals/:key')).toBe('adaptation');
    expect(featureForRoute('/api/v1/candidate/connection-contacts')).toBe('company_connections');
    expect(featureForRoute('/api/v1/candidate/connection-contacts/linkedin-import')).toBeNull();
    expect(featureForRoute('/api/v1/candidate/b640/interview-sessions')).toBeNull();
    expect(featureForRoute('/api/v1/candidate/resume/ats-assessment')).toBeNull();
  });

  it('names the plan that opens the feature', () => {
    expect(featureLockedMessage('skill_checks')).toContain('Pro');
    expect(featureLockedMessage('interview_debrief')).toContain('Max');
    expect(TARIFF_FEATURES.adaptation.minPlan).toBe('basic');
  });
});
