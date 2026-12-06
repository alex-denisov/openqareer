import type { TariffFeatureId } from '../../../../server/billing/tariffFeatures';

/** Какая закрытая по тарифу функция стоит за узлом карты (B836); остальные узлы открыты всем. */
export const NODE_FEATURE: Readonly<Record<string, TariffFeatureId>> = {
  a02: 'company_connections',
  d01: 'adaptation',
  d01a: 'adaptation',
  d01b: 'adaptation',
  d01c: 'adaptation',
  d01d: 'adaptation',
  d01e: 'adaptation',
  d01f: 'adaptation',
  d02: 'career_goals_kpi',
  d02a: 'career_goals_kpi',
  d02b: 'career_goals_kpi',
  d02k: 'career_goals_kpi',
  d02l: 'career_goals_kpi',
  i03: 'interview_questions',
  c04: 'skill_checks',
  i04: 'interview_debrief',
  i04b: 'interview_debrief',
  i04c: 'interview_debrief',
  a03: 'linkedin_management',
  a03b: 'linkedin_management',
  a03p: 'linkedin_management',
  a05: 'linkedin_management',
  a05c: 'linkedin_management',
};
