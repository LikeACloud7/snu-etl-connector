import { describe, expect, it } from 'vitest';

import { isAuthorized, presentedSecret, secretsMatch } from '../src/auth.js';
import { CanvasClient, CanvasError, mapLimit, nextLink } from '../src/canvas.js';
import { loadConfig } from '../src/config.js';
import { MemoryStore, SeenIndex, stateKeyFor } from '../src/state.js';
import { formatKst, htmlToText } from '../src/text.js';

const SECRET = 'a-very-long-connector-secret-0123456789';

describe('text', () => {
  it('HTML을 텍스트로 바꾼다', () => {
    expect(htmlToText('<p>안녕 &amp; 반가워&nbsp;요</p><script>alert(1)</script><p>둘째 &#48;&#x31;</p>')).toBe('안녕 & 반가워 요\n둘째 01');
    expect(htmlToText('<a href="https://a.test/x">https://a.test/x</a>')).toBe('https://a.test/x');
    expect(htmlToText(null)).toBe('');
  });

  it('긴 본문은 자른다', () => {
    const text = htmlToText(`<p>${'가'.repeat(100)}</p>`, 20);
    expect(text.startsWith('가'.repeat(20))).toBe(true);
    expect(text).toContain('이하 생략');
  });

  it('한국 시간으로 표기한다', () => {
    // 2026-12-14 14:59 UTC = 12월 14일 23:59 KST
    const formatted = formatKst('2026-12-14T14:59:00Z');
    expect(formatted).toContain('12월 14일');
    expect(formatted).toContain('23:59');
    // 자정은 24:00이 아니라 00:00
    expect(formatKst('2026-12-14T15:00:00Z')).toContain('00:00');
    expect(formatKst('nonsense')).toBeNull();
    expect(formatKst(null)).toBeNull();
  });
});

describe('auth', () => {
  const request = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

  it('Authorization 헤더의 비밀값을 받는다', () => {
    expect(isAuthorized(request('https://x.test/mcp', { Authorization: `Bearer ${SECRET}` }), SECRET, false)).toBe(true);
    expect(isAuthorized(request('https://x.test/mcp', { authorization: `bearer ${SECRET}` }), SECRET, false)).toBe(true);
    expect(isAuthorized(request('https://x.test/mcp', { 'X-Connector-Key': SECRET }), SECRET, false)).toBe(true);
  });

  it('틀리거나 없으면 거절한다', () => {
    expect(isAuthorized(request('https://x.test/mcp'), SECRET, false)).toBe(false);
    expect(isAuthorized(request('https://x.test/mcp', { Authorization: 'Bearer nope' }), SECRET, false)).toBe(false);
    expect(isAuthorized(request('https://x.test/mcp', { Authorization: `Bearer ${SECRET}` }), null, false)).toBe(false);
    expect(secretsMatch(`${SECRET}x`, SECRET)).toBe(false);
  });

  it('주소에 넣은 비밀값은 허용했을 때만 받는다', () => {
    const inPath = request(`https://x.test/mcp/${SECRET}`);
    const inQuery = request(`https://x.test/api/mcp?key=${SECRET}`);
    expect(isAuthorized(inPath, SECRET, false)).toBe(false);
    expect(isAuthorized(inQuery, SECRET, false)).toBe(false);
    expect(isAuthorized(inPath, SECRET, true)).toBe(true);
    expect(isAuthorized(inQuery, SECRET, true)).toBe(true);
    expect(presentedSecret(request('https://x.test/mcp'), true)).toBeNull();
  });
});

describe('config', () => {
  it('기본값과 선택 항목을 읽는다', () => {
    const config = loadConfig({});
    expect(config.baseUrl).toBe('https://myetl.snu.ac.kr');
    expect(config.token).toBeNull();
    expect(config.connectorSecret).toBeNull();
    expect(config.store).toBeNull();
    expect(config.digest).toBeNull();
  });

  it('짧은 접속 비밀값은 쓰지 않는다', () => {
    expect(loadConfig({ CONNECTOR_SECRET: 'short' }).connectorSecret).toBeNull();
    expect(loadConfig({ CONNECTOR_SECRET: ` ${SECRET} ` }).connectorSecret).toBe(SECRET);
  });

  it('Vercel이 넣어 주는 KV 변수 이름도 받는다', () => {
    const config = loadConfig({ KV_REST_API_URL: 'https://kv.test/', KV_REST_API_TOKEN: 't' });
    expect(config.store).toEqual({ url: 'https://kv.test', token: 't' });
  });

  it('http 주소는 거절한다 (로컬 제외)', () => {
    expect(() => loadConfig({ ETL_BASE_URL: 'http://evil.test' })).toThrow();
    expect(loadConfig({ ETL_BASE_URL: 'http://localhost:3000/' }).baseUrl).toBe('http://localhost:3000');
  });
});

describe('canvas client', () => {
  it('Link 헤더에서 다음 페이지를 찾는다', () => {
    expect(nextLink('<https://a.test/?page=1>; rel="current", <https://a.test/?page=2>; rel="next"')).toBe('https://a.test/?page=2');
    expect(nextLink('<https://a.test/?page=1>; rel="current"')).toBeNull();
    expect(nextLink(null)).toBeNull();
  });

  it('eTL이 아닌 주소로는 토큰을 보내지 않는다', async () => {
    let called = false;
    const client = new CanvasClient({
      baseUrl: 'https://etl.test',
      token: 'secret-token',
      fetchImpl: (async () => {
        called = true;
        return new Response('[]');
      }) as typeof fetch,
    });
    await expect(client.get('https://evil.test/api/v1/users/self')).rejects.toBeInstanceOf(CanvasError);
    expect(called).toBe(false);
  });

  it('다음 페이지 링크가 다른 서버를 가리켜도 따라가지 않는다', async () => {
    const client = new CanvasClient({
      baseUrl: 'https://etl.test',
      token: 'secret-token',
      fetchImpl: (async () =>
        new Response('[1]', { headers: { Link: '<https://evil.test/steal>; rel="next"' } })) as typeof fetch,
    });
    await expect(client.getAll('/api/v1/courses')).rejects.toBeInstanceOf(CanvasError);
  });

  it('오류 종류를 구분한다', async () => {
    const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      new CanvasClient({
        baseUrl: 'https://etl.test',
        token: 't',
        fetchImpl: (async () => new Response(JSON.stringify(body), { status, headers })) as typeof fetch,
      });
    const kind = async (client: CanvasClient) => ((await client.get('/x').catch((error: unknown) => error)) as CanvasError).kind;
    expect(await kind(respond(401, { errors: [{ message: 'Invalid access token.' }] }, { 'WWW-Authenticate': 'Bearer realm="canvas-lms"' }))).toBe('unauthenticated');
    expect(await kind(respond(401, { status: '권한이 없음', errors: [{ message: '권한 없음' }] }))).toBe('forbidden');
    expect(await kind(respond(404, { errors: [{ message: 'nope' }] }))).toBe('not_found');
    expect(await kind(respond(403, { errors: [{ message: '403 Forbidden (Rate Limit Exceeded)' }] }))).toBe('rate_limited');
    expect(await kind(respond(500, {}))).toBe('other');
  });

  it('연결 실패는 network 오류로 바꾸고 토큰을 메시지에 넣지 않는다', async () => {
    const client = new CanvasClient({
      baseUrl: 'https://etl.test',
      token: 'super-secret-token',
      fetchImpl: (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch,
    });
    const error = (await client.get('/x').catch((caught: unknown) => caught)) as CanvasError;
    expect(error.kind).toBe('network');
    expect(error.message).not.toContain('super-secret-token');
  });

  it('mapLimit은 순서를 지키고 동시 실행 수를 넘지 않는다', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (value) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return value * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBeLessThanOrEqual(2);
  });
});

describe('SeenIndex', () => {
  it('처음 본 과목은 기준선으로, 그 뒤 새 항목만 시각을 적는다', async () => {
    const store = new MemoryStore();
    const first = await SeenIndex.load(store, 'k');
    first.observe(1, [10, 11], 1000);
    await first.save();
    expect(first.firstSeen(1, 10)).toBe(0);

    const second = await SeenIndex.load(store, 'k');
    second.observe(1, [10, 12], 2000);
    expect(second.firstSeen(1, 10)).toBe(0);
    expect(second.firstSeen(1, 12)).toBe(2000);
    expect(second.firstSeen(1, 11)).toBeUndefined(); // 사라진 항목은 지운다
    await second.save();

    const third = await SeenIndex.load(store, 'k');
    third.observe(1, [10, 12], 3000);
    expect(third.firstSeen(1, 12)).toBe(2000); // 처음 본 시각은 바뀌지 않는다
  });

  it('깨진 저장값은 버리고 새로 시작한다', async () => {
    const store = new MemoryStore();
    await store.set('k', '{not json');
    const index = await SeenIndex.load(store, 'k');
    index.observe(1, [1], 5);
    expect(index.firstSeen(1, 1)).toBe(0);
  });

  it('저장 키에 토큰이 그대로 들어가지 않는다', () => {
    const key = stateKeyFor('my-etl-token-value');
    expect(key).not.toContain('my-etl-token-value');
    expect(key).toBe(stateKeyFor('my-etl-token-value'));
    expect(key).not.toBe(stateKeyFor('another-token'));
  });
});
