import { describe, expect, it, vi } from 'vitest';
import { FootprintSourceError } from './footprintAdapter';
import { FootprintRequestGate } from './requestScheduler';
import { createSocialNetworkAdapter, type SocialNetwork } from './socialNetworkAdapter';

const gate = () => new FootprintRequestGate({ wait: async () => undefined, now: () => 1_000 });
const NOW = () => new Date('2026-11-29T14:00:00.000Z');
const signal = () => new AbortController().signal;

function run(network: SocialNetwork, response: Response, username = 'ada_l') {
  const fetchFixture = vi.fn(async () => response);
  const adapter = createSocialNetworkAdapter(network, {
    fetch: fetchFixture,
    now: NOW,
    requestGate: gate(),
  });
  return { fetchFixture, result: adapter.run({ username }, signal()) };
}

const page = (body: string, status = 200) => new Response(body, { status });

describe('B668: Instagram, TikTok и Reddit по нику кандидата', () => {
  it('TikTok: страница с ником есть — находка «не подтверждено» со ссылкой на профиль', async () => {
    const { fetchFixture, result } = run(
      'tiktok',
      page('<script>{"statusCode":0,"userInfo":{"user":{"uniqueId":"ada_l"}}}</script>'),
    );
    const findings = await result;
    expect(String((fetchFixture.mock.calls[0] as unknown[])[0])).toBe('https://www.tiktok.com/@ada_l');
    expect(findings).toEqual([{
      adapter: 'tiktok',
      kind: 'profile',
      url: 'https://www.tiktok.com/@ada_l',
      title: 'TikTok',
      detail: 'Страница с вашим ником существует.',
      match: 'unknown',
      observedAt: '2026-11-29T14:00:00.000Z',
      receipt: { method: 'GET', source: 'TikTok', query: 'username=ada_l' },
    }]);
  });

  it('TikTok: ника нет — пусто; ответ без признаков — проверка не удалась', async () => {
    await expect(run('tiktok', page('{"statusCode":10221}')).result).resolves.toEqual([]);
    await expect(run('tiktok', page('<html>captcha</html>')).result)
      .rejects.toBeInstanceOf(FootprintSourceError);
  });

  it('Instagram: карточка профиля есть — находка со ссылкой на профиль, не на карточку', async () => {
    const { fetchFixture, result } = run(
      'instagram',
      page('<div class="Content EmbedFrame EmbedFrameWithProfile"></div>'),
    );
    const [finding] = await result;
    expect(String((fetchFixture.mock.calls[0] as unknown[])[0]))
      .toBe('https://www.instagram.com/ada_l/embed/');
    expect(finding).toMatchObject({ adapter: 'instagram', url: 'https://www.instagram.com/ada_l/', match: 'unknown' });
  });

  it('Instagram: «карточка сломана» — закрытый или нет профиля, не различить: проверка не удалась', async () => {
    await expect(run('instagram', page('<div class="Embed EmbedIsBroken"></div>')).result)
      .rejects.toBeInstanceOf(FootprintSourceError);
    await expect(run('instagram', new Response(null, { status: 302, headers: { location: '/accounts/login/' } })).result)
      .rejects.toBeInstanceOf(FootprintSourceError);
  });

  it('Reddit: профиль есть, нет — 404, закрытый доступ — проверка не удалась', async () => {
    const found = await run('reddit', page('{"kind": "t2", "data": {"name": "ada_l"}}')).result;
    expect(found[0]).toMatchObject({ adapter: 'reddit', url: 'https://www.reddit.com/user/ada_l/' });
    await expect(run('reddit', page('{"message": "Not Found", "error": 404}', 404)).result).resolves.toEqual([]);
    await expect(run('reddit', page('blocked', 403)).result).rejects.toBeInstanceOf(FootprintSourceError);
  });

  it('ник с недопустимыми знаками в адрес не подставляется', async () => {
    const { fetchFixture, result } = run('tiktok', page('{"statusCode":0}'), 'ada/../x');
    await expect(result).rejects.toBeInstanceOf(FootprintSourceError);
    expect(fetchFixture).not.toHaveBeenCalled();
  });
});
