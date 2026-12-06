import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeaturePlanId } from '../billing/tariffFeatures';
import { registerTariffFeatureGuard } from './tariffFeatureGuard';

const open: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

async function build(plan: FeaturePlanId, billingEnforcement = true) {
  const app = Fastify();
  await app.register(cookie);
  const deps = {
    config: { billingEnforcement, cookieName: 'sid' },
    billingRepository: { getEffectivePlanForCandidate: () => plan },
    candidateStore: { authenticate: (token: string) => (token === 'good' ? { id: 'c1' } : null) },
    authService: { authenticate: () => null },
  };
  registerTariffFeatureGuard(app, deps as never);
  app.get('/api/v1/candidate/role-skill-assessments/current', async () => ({ ok: true }));
  app.get('/api/v1/coach/adaptation-context/:key', async () => ({ ok: true }));
  app.get('/api/v1/candidate/resume/ats-assessment', async () => ({ ok: true }));
  await app.ready();
  open.push(() => app.close());
  return app;
}

const AUTH = { authorization: 'Bearer good' };

describe('tariff feature guard (B836)', () => {
  it('refuses a locked feature on Free with 402 feature_locked and the plan to buy', async () => {
    const app = await build('free');
    const response = await app.inject({
      url: '/api/v1/candidate/role-skill-assessments/current',
      headers: AUTH,
    });
    expect(response.statusCode).toBe(402);
    const { error } = response.json();
    expect(error.code).toBe('feature_locked');
    expect(error.details).toMatchObject({
      feature: 'skill_checks',
      requiredPlan: 'pro',
      plan: 'free',
    });
  });

  it('refuses Standard for a Pro feature but lets Standard into its own', async () => {
    const app = await build('basic');
    expect(
      (await app.inject({ url: '/api/v1/candidate/role-skill-assessments/current', headers: AUTH }))
        .statusCode,
    ).toBe(402);
    expect(
      (await app.inject({ url: '/api/v1/coach/adaptation-context/x', headers: AUTH })).statusCode,
    ).toBe(200);
  });

  it('opens a feature on the plan that has it and never blocks open routes', async () => {
    const app = await build('pro');
    expect(
      (await app.inject({ url: '/api/v1/candidate/role-skill-assessments/current', headers: AUTH }))
        .statusCode,
    ).toBe(200);
    const free = await build('free');
    expect(
      (await free.inject({ url: '/api/v1/candidate/resume/ats-assessment', headers: AUTH }))
        .statusCode,
    ).toBe(200);
  });

  it('does nothing without billing enforcement and leaves 401 to the route without a session', async () => {
    const off = await build('free', false);
    expect(
      (await off.inject({ url: '/api/v1/coach/adaptation-context/x', headers: AUTH })).statusCode,
    ).toBe(200);
    const on = await build('free');
    expect((await on.inject({ url: '/api/v1/coach/adaptation-context/x' })).statusCode).toBe(200);
  });
});
