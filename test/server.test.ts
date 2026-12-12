import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';
import { createApp, type App } from '../src/http.js';
import { MemoryStore } from '../src/state.js';
import { BASE, COURSE_A, NOW, TOKEN, createFakeCanvas } from './fake-canvas.js';

const SECRET = 'connector-secret-for-tests-0123456789';
const URL_MCP = 'https://connector.test/mcp';

function makeApp(env: Record<string, string> = {}) {
  const fake = createFakeCanvas();
  const config = loadConfig({ ETL_BASE_URL: BASE, ETL_TOKEN: TOKEN, CONNECTOR_SECRET: SECRET, ...env });
  const app = createApp({ config, fetchImpl: fake.fetch, store: new MemoryStore(), now: () => NOW });
  return { app, fake };
}

async function connect(app: App, mode: 'legacy' | 'auto', secret = SECRET): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(URL_MCP), {
    fetch: (input, init) => app.mcp(new Request(input, init)),
    requestInit: { headers: { Authorization: `Bearer ${secret}` } },
  });
  const client = new Client({ name: 'test-client', version: '0.0.0' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  return client;
}

function textOf(result: { content?: unknown }): string {
  const first = (result.content as Array<{ type: string; text?: string }> | undefined)?.[0];
  return first?.text ?? '';
}

const rpc = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_MCP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });

/** 응답이 JSON이든 SSE(한 건짜리 스트림)든 JSON-RPC 메시지를 꺼낸다. */
async function readRpc<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
    return JSON.parse(data) as T;
  }
  return JSON.parse(text) as T;
}

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
};

describe('인증', () => {
  it('비밀값 없이 오면 401', async () => {
    const { app, fake } = makeApp();
    const response = await app.mcp(rpc(INITIALIZE));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect(fake.calls).toEqual([]);
  });

  it('틀린 비밀값이면 401', async () => {
    const { app } = makeApp();
    const response = await app.mcp(rpc(INITIALIZE, { Authorization: 'Bearer wrong-secret' }));
    expect(response.status).toBe(401);
  });

  it('서버에 비밀값이 설정되지 않았으면 누구에게도 열지 않는다 (503)', async () => {
    const fake = createFakeCanvas();
    const config = loadConfig({ ETL_BASE_URL: BASE, ETL_TOKEN: TOKEN });
    const app = createApp({ config, fetchImpl: fake.fetch, store: null });
    const response = await app.mcp(rpc(INITIALIZE, { Authorization: 'Bearer anything' }));
    expect(response.status).toBe(503);
    expect(fake.calls).toEqual([]);
  });

  it('주소에 넣은 비밀값은 기본으로 꺼져 있고, 켜면 동작한다', async () => {
    const off = makeApp();
    const inUrl = () =>
      new Request(`${URL_MCP}/${SECRET}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify(INITIALIZE),
      });
    expect((await off.app.mcp(inUrl())).status).toBe(401);
    const on = makeApp({ ALLOW_URL_SECRET: '1' });
    expect((await on.app.mcp(inUrl())).status).toBe(200);
  });
});

describe('MCP 프로토콜', () => {
  it('구형(2025) 클라이언트: initialize 뒤 세션 없이 tools/list가 된다', async () => {
    const { app } = makeApp();
    const auth = { Authorization: `Bearer ${SECRET}` };
    const init = await app.mcp(rpc(INITIALIZE, auth));
    expect(init.status).toBe(200);
    const initBody = await readRpc<{ result: { serverInfo: { name: string }; capabilities: { tools?: unknown } } }>(init);
    expect(initBody.result.serverInfo.name).toBe('snu-etl');
    expect(initBody.result.capabilities.tools).toBeDefined();

    const list = await app.mcp(
      rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { ...auth, 'MCP-Protocol-Version': '2025-06-18' }),
    );
    expect(list.status).toBe(200);
    const listBody = await readRpc<{ result: { tools: Array<{ name: string }> } }>(list);
    expect(listBody.result.tools).toHaveLength(6);
  });

  for (const mode of ['legacy', 'auto'] as const) {
    describe(`SDK 클라이언트 (${mode})`, () => {
      it('도구 6개가 모두 읽기 전용으로 등록돼 있다', async () => {
        const { app } = makeApp();
        const client = await connect(app, mode);
        const { tools } = await client.listTools();
        expect(tools.map((tool) => tool.name).sort()).toEqual(
          ['get_announcements', 'get_assignment', 'get_course_materials', 'get_deadlines', 'list_courses', 'whats_new'].sort(),
        );
        for (const tool of tools) {
          expect(tool.annotations?.readOnlyHint).toBe(true);
          expect(tool.title).toBeTruthy();
          expect(tool.description?.length).toBeGreaterThan(20);
        }
        await client.close();
      });

      it('whats_new가 요약을 돌려준다', async () => {
        const { app } = makeApp();
        const client = await connect(app, mode);
        const result = await client.callTool({ name: 'whats_new', arguments: {} });
        expect(result.isError).toBeFalsy();
        const data = JSON.parse(textOf(result)) as { summary: string; tracking: string; new_announcements: unknown[] };
        expect(data.summary).toBe('새 공지 1건, 새 자료 3건, 새 과제 1건, 7일 내 마감 1건, 기한 지난 미제출 1건');
        expect(data.tracking).toBe('first_seen_index');
        expect(data.new_announcements).toHaveLength(1);
        await client.close();
      });

      it('나머지 도구도 동작한다', async () => {
        const { app } = makeApp();
        const client = await connect(app, mode);
        const call = async (name: string, args: Record<string, unknown>) =>
          JSON.parse(textOf(await client.callTool({ name, arguments: args }))) as Record<string, unknown>;

        expect((await call('list_courses', {})).courses).toHaveLength(3);
        expect((await call('list_courses', { include_past_terms: true })).courses).toHaveLength(4);
        expect((await call('get_announcements', { days: 7 })).count).toBe(2);
        expect((await call('get_announcements', { days: 7, course_id: COURSE_A })).count).toBe(1);
        expect(((await call('get_deadlines', {})).upcoming as unknown[]).length).toBe(1);
        expect(((await call('get_course_materials', { course_id: COURSE_A })).modules as unknown[]).length).toBe(2);
        expect((await call('get_assignment', { course_id: COURSE_A, assignment_id: 7001 })).title).toBe('과제 3');
        await client.close();
      });

      it('잘못된 입력과 없는 과목은 도구 오류로 알려 준다', async () => {
        const { app } = makeApp();
        const client = await connect(app, mode);
        const missing = await client.callTool({ name: 'get_course_materials', arguments: { course_id: 424242 } });
        expect(missing.isError).toBe(true);
        expect(textOf(missing)).toContain('list_courses');

        const badSince = await client.callTool({ name: 'whats_new', arguments: { since: '어제쯤' } });
        expect(badSince.isError).toBe(true);

        const future = await client.callTool({ name: 'whats_new', arguments: { since: '2030-01-01T00:00:00Z' } });
        expect(future.isError).toBe(true);
        await client.close();
      });
    });
  }

  it('eTL 토큰이 없으면 설정 안내를 돌려준다', async () => {
    const fake = createFakeCanvas();
    const config = loadConfig({ ETL_BASE_URL: BASE, CONNECTOR_SECRET: SECRET });
    const app = createApp({ config, fetchImpl: fake.fetch, store: null });
    const client = await connect(app, 'legacy');
    const result = await client.callTool({ name: 'list_courses', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('ETL_TOKEN');
    await client.close();
  });

  it('eTL 토큰이 틀리면 토큰 값을 드러내지 않고 재발급을 안내한다', async () => {
    const fake = createFakeCanvas();
    const config = loadConfig({ ETL_BASE_URL: BASE, ETL_TOKEN: 'expired-token-value', CONNECTOR_SECRET: SECRET });
    const app = createApp({ config, fetchImpl: fake.fetch, store: null });
    const client = await connect(app, 'legacy');
    const result = await client.callTool({ name: 'whats_new', arguments: {} });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('새 액세스 토큰');
    expect(textOf(result)).not.toContain('expired-token-value');
    await client.close();
  });
});
