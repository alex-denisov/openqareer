import { describe, expect, it } from 'vitest';
import { createApp, resources } from './authRoutesTestSupport';

const ORIGIN = 'http://localhost:3000';
const DELETION = '/api/v1/candidate/account/deletion';

async function setup() {
  const app = await createApp(
    undefined,
    undefined,
    undefined,
    {},
    {
      cabinetB640Usernames: ['candidate.test'],
    },
  );
  const login = () =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'candidate.test', password: 'candidate-password-for-tests' },
    });
  const as = (token: string) => ({ authorization: `Bearer ${token}`, origin: ORIGIN });
  return { app, login, as, auth: resources.at(-1)!.auth };
}

describe('B810: после запроса на удаление вход закрыт', () => {
  it('закрывает все сессии и отклоняет новый вход понятным текстом', async () => {
    const { app, login, as } = await setup();
    const first = (await login()).json().data.sessionToken as string;
    const second = (await login()).json().data.sessionToken as string;

    const requested = await app.inject({ method: 'POST', url: DELETION, headers: as(second) });
    expect(requested.statusCode).toBe(200);
    expect(String(requested.headers['set-cookie'])).toContain('Max-Age=0');

    for (const token of [first, second]) {
      const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: as(token) });
      expect(me.json().data).toBeNull();
      const profile = await app.inject({
        method: 'GET',
        url: '/api/v1/candidate/me',
        headers: as(token),
      });
      expect(profile.statusCode).toBe(401);
    }

    const refused = await login();
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('account_deletion_requested');
    expect(refused.json().error.message).toMatch(/вход закрыт.*privacy@openqareer\.com/u);
    expect(refused.headers['set-cookie']).toBeUndefined();
  });

  it('неверный пароль не выдаёт, что запрошено удаление', async () => {
    const { app, login, as } = await setup();
    const token = (await login()).json().data.sessionToken as string;
    await app.inject({ method: 'POST', url: DELETION, headers: as(token) });
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'candidate.test', password: 'wrong-password-here' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('invalid_credentials');
  });

  it('вход без пароля (passkey, второй фактор, приложение) тоже не выдаёт сессию', async () => {
    const { app, login, as, auth } = await setup();
    const issued = (await login()).json().data;
    const { userId } = auth.authenticate(issued.sessionToken)!;
    await app.inject({ method: 'POST', url: DELETION, headers: as(issued.sessionToken) });
    expect(() => auth.issueSessionForUser(userId)).toThrow('account deletion requested');
    expect(() => auth.issueAppSession(userId)).toThrow('account deletion requested');
  });

  it('другой аккаунт входит как прежде', async () => {
    const { app, login, as } = await setup();
    const token = (await login()).json().data.sessionToken as string;
    await app.inject({ method: 'POST', url: DELETION, headers: as(token) });
    const admin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'admin.test', password: 'admin-password-for-tests' },
    });
    expect(admin.statusCode).toBe(200);
  });

  it('администратор не входит от имени, но может вернуть аккаунт по обращению', async () => {
    const { app, login, as, auth } = await setup();
    const token = (await login()).json().data.sessionToken as string;
    const { userId } = auth.authenticate(token)!;
    await app.inject({ method: 'POST', url: DELETION, headers: as(token) });
    const admin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'admin.test', password: 'admin-password-for-tests' },
    });
    const headers = as(admin.json().data.sessionToken as string);

    const impersonated = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${userId}/impersonate`,
      headers,
    });
    expect(impersonated.statusCode).toBe(400);
    expect(impersonated.headers['set-cookie']).toBeUndefined();

    const url = `/api/v1/admin/users/${userId}/account-deletion`;
    const stranger = await app.inject({ method: 'DELETE', url, headers: { origin: ORIGIN } });
    expect(stranger.statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
    expect((await login()).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(404);
  });

  it('из входа «от имени» удаление не запросить', async () => {
    const { app, login, as, auth } = await setup();
    const token = (await login()).json().data.sessionToken as string;
    const { userId } = auth.authenticate(token)!;
    const adminLogin = await auth.login('admin.test', 'admin-password-for-tests');
    const impersonated = await auth.impersonateUser(userId, adminLogin!.principal);
    const refused = await app.inject({
      method: 'POST',
      url: DELETION,
      headers: as(impersonated.sessionToken),
    });
    expect(refused.json().error?.code).toBe('impersonation_forbidden');
    expect((await login()).statusCode).toBe(200);
  });
});
