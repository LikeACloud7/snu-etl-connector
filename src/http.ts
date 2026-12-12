import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';

import { isAuthorized, secretsMatch } from './auth.js';
import { CanvasClient, CanvasError } from './canvas.js';
import { loadConfig, MIN_SECRET_LENGTH, type Config } from './config.js';
import { buildDigest, sendDigest } from './digest.js';
import { whatsNew } from './etl.js';
import { buildServer, SERVER_NAME, SERVER_VERSION, type ServerDeps } from './tools.js';
import { stateKeyFor, UpstashStore, type StateStore } from './state.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AppOverrides {
  config?: Config;
  /** eTL·저장소·메일 요청에 쓸 fetch (테스트용). */
  fetchImpl?: typeof fetch;
  store?: StateStore | null;
  now?: () => Date;
}

export interface App {
  mcp(request: Request): Promise<Response>;
  cron(request: Request): Promise<Response>;
  health(): Response;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

/** 설정을 읽어 커넥터의 HTTP 진입점들을 만든다. */
export function createApp(overrides: AppOverrides = {}): App {
  const config = overrides.config ?? loadConfig();
  const fetchImpl = overrides.fetchImpl ?? fetch;
  const client = config.token ? new CanvasClient({ baseUrl: config.baseUrl, token: config.token, fetchImpl }) : null;
  const store: StateStore | null =
    overrides.store !== undefined
      ? overrides.store
      : config.store
        ? new UpstashStore(config.store.url, config.store.token, fetchImpl)
        : null;
  const stateKey = config.token ? stateKeyFor(config.token) : undefined;

  const deps: ServerDeps = {
    client,
    store,
    ...(stateKey ? { stateKey } : {}),
    ...(overrides.now ? { now: overrides.now } : {}),
  };
  const handler: McpHttpHandler = createMcpHandler(() => buildServer(deps), {
    onerror: (error) => console.error('[mcp]', error.message),
  });

  return {
    async mcp(request) {
      if (!config.connectorSecret) {
        return json(503, {
          error: `서버에 CONNECTOR_SECRET이 설정되지 않았습니다 (${MIN_SECRET_LENGTH}자 이상). 설정하기 전에는 모든 요청을 거절합니다.`,
        });
      }
      if (!isAuthorized(request, config.connectorSecret, config.allowUrlSecret)) {
        return json(401, { error: '인증에 실패했습니다. Authorization: Bearer <CONNECTOR_SECRET> 헤더가 필요합니다.' }, {
          'WWW-Authenticate': 'Bearer',
        });
      }
      return handler.fetch(request);
    },

    async cron(request) {
      const auth = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization')?.trim() ?? '')?.[1];
      if (!config.cronSecret || !auth || !secretsMatch(auth, config.cronSecret)) {
        return json(401, { error: 'unauthorized' });
      }
      if (!client) return json(200, { ok: false, skipped: 'ETL_TOKEN이 없습니다.' });
      try {
        const now = overrides.now?.() ?? new Date();
        const news = await whatsNew(client, {
          since: new Date(now.getTime() - DAY_MS),
          daysAhead: 3,
          now,
          store,
          ...(stateKey ? { stateKey } : {}),
        });
        const digest = buildDigest(news);
        let mailed = false;
        if (config.digest && (!digest.empty || config.digestSendEmpty)) {
          await sendDigest(digest, config.digest, fetchImpl);
          mailed = true;
        }
        return json(200, { ok: true, summary: news.summary, tracking: news.tracking, mailed });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('[cron]', message);
        return json(error instanceof CanvasError && error.kind === 'unauthenticated' ? 401 : 500, { ok: false, error: message });
      }
    },

    health() {
      return json(200, { ok: true, name: SERVER_NAME, version: SERVER_VERSION });
    },
  };
}

let shared: App | undefined;

/** Vercel 함수들이 함께 쓰는 앱 (콜드 스타트마다 한 번 만든다). */
export function getApp(): App {
  shared ??= createApp();
  return shared;
}
