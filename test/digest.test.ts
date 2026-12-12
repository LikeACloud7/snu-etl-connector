import { describe, expect, it } from 'vitest';

import { CanvasClient } from '../src/canvas.js';
import { loadConfig } from '../src/config.js';
import { buildDigest, sendDigest } from '../src/digest.js';
import { whatsNew } from '../src/etl.js';
import { createApp } from '../src/http.js';
import { MemoryStore } from '../src/state.js';
import { BASE, NOW, TOKEN, createFakeCanvas } from './fake-canvas.js';

const CRON_SECRET = 'cron-secret-value';
const HOUR = 3600_000;

async function sampleNews() {
  const fake = createFakeCanvas();
  const client = new CanvasClient({ baseUrl: BASE, token: TOKEN, fetchImpl: fake.fetch });
  return whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
}

describe('buildDigest', () => {
  it('새 소식을 제목·텍스트·HTML로 만든다', async () => {
    const digest = buildDigest(await sampleNews());
    expect(digest.empty).toBe(false);
    expect(digest.subject).toBe('[eTL] 새 공지 1건, 새 자료 3건, 새 과제 1건, 7일 내 마감 1건, 기한 지난 미제출 1건');
    expect(digest.text).toContain('■ 다가오는 마감 (1)');
    expect(digest.text).toContain('[자료구조] 과제 3');
    expect(digest.text).toContain('■ 새 강의자료 (3)');
    expect(digest.html).toContain('<h3>새 공지 (1)</h3>');
    expect(digest.html).toContain(`href="${BASE}/courses/1001/discussion_topics/5001"`);
  });

  it('HTML에 들어가는 제목은 이스케이프한다', async () => {
    const news = await sampleNews();
    const first = news.new_announcements[0];
    if (first) first.title = '<script>alert(1)</script>';
    const digest = buildDigest(news);
    expect(digest.html).not.toContain('<script>');
    expect(digest.html).toContain('&#60;script&#62;');
  });

  it('새 소식이 없으면 empty', async () => {
    const news = await sampleNews();
    news.new_announcements = [];
    news.new_materials = [];
    news.new_assignments = [];
    news.upcoming_deadlines = [];
    news.overdue = [];
    const digest = buildDigest(news);
    expect(digest.empty).toBe(true);
    expect(digest.subject).toBe('[eTL] 새 소식 없음');
  });
});

describe('sendDigest', () => {
  it('Resend API로 보낸다', async () => {
    const sent: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response('{"id":"x"}', { status: 200 });
    }) as unknown as typeof fetch;
    await sendDigest(buildDigest(await sampleNews()), { apiKey: 're_test', to: 'me@example.com', from: 'eTL <a@b.test>' }, fetchImpl);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe('https://api.resend.com/emails');
    expect(new Headers(sent[0]?.init.headers).get('authorization')).toBe('Bearer re_test');
    const body = JSON.parse(String(sent[0]?.init.body)) as { to: string[]; subject: string; from: string };
    expect(body.to).toEqual(['me@example.com']);
    expect(body.subject).toContain('[eTL]');
  });

  it('실패하면 오류를 던진다', async () => {
    const fetchImpl = (async () => new Response('{"message":"bad key"}', { status: 401 })) as unknown as typeof fetch;
    await expect(
      sendDigest(buildDigest(await sampleNews()), { apiKey: 'x', to: 'me@example.com', from: 'a@b.test' }, fetchImpl),
    ).rejects.toThrow('401');
  });
});

describe('크론 엔드포인트', () => {
  function makeCronApp(env: Record<string, string>) {
    const fake = createFakeCanvas();
    const mails: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' || input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.resend.com/')) {
        mails.push(String(init?.body));
        return new Response('{"id":"x"}');
      }
      return fake.fetch(input, init);
    }) as typeof fetch;
    const config = loadConfig({ ETL_BASE_URL: BASE, ETL_TOKEN: TOKEN, CRON_SECRET, ...env });
    const store = new MemoryStore();
    return { app: createApp({ config, fetchImpl, store, now: () => NOW }), mails, fake, store };
  }
  const cronRequest = (secret?: string) =>
    new Request('https://connector.test/api/cron/digest', { headers: secret ? { Authorization: `Bearer ${secret}` } : {} });

  it('CRON_SECRET이 맞아야 실행된다', async () => {
    const { app, fake } = makeCronApp({});
    expect((await app.cron(cronRequest())).status).toBe(401);
    expect((await app.cron(cronRequest('wrong'))).status).toBe(401);
    expect(fake.calls).toEqual([]);
  });

  it('CRON_SECRET이 서버에 없으면 항상 거절한다', async () => {
    const fake = createFakeCanvas();
    const config = loadConfig({ ETL_BASE_URL: BASE, ETL_TOKEN: TOKEN });
    const app = createApp({ config, fetchImpl: fake.fetch, store: null });
    expect((await app.cron(cronRequest('anything'))).status).toBe(401);
  });

  it('메일 설정이 없으면 색인만 갱신하고 메일은 보내지 않는다', async () => {
    const { app, mails, store } = makeCronApp({});
    const response = await app.cron(cronRequest(CRON_SECRET));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, mailed: false, tracking: 'first_seen_index' });
    expect(mails).toHaveLength(0);
    const keys = [...(store as unknown as { data: Map<string, string> }).data.keys()];
    expect(keys).toHaveLength(1);
  });

  it('메일 설정이 있으면 요약 메일을 보낸다', async () => {
    const { app, mails } = makeCronApp({ RESEND_API_KEY: 're_test', DIGEST_TO: 'me@example.com' });
    const response = await app.cron(cronRequest(CRON_SECRET));
    expect(await response.json()).toMatchObject({ ok: true, mailed: true });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toContain('me@example.com');
  });
});
