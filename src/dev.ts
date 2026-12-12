import { createServer } from 'node:http';

import { loadConfig } from './config.js';
import { createApp } from './http.js';

// 로컬 개발용 서버. `npm run dev` 로 띄우면 http://127.0.0.1:8787/mcp 에서 커넥터가 동작한다.
const config = loadConfig();
const app = createApp({ config });
const port = Number(process.env.PORT ?? 8787);

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `127.0.0.1:${port}`}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const entry of value) headers.append(name, entry);
      else if (value !== undefined) headers.set(name, value);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && chunks.length > 0;
    const request = new Request(url, {
      method: req.method ?? 'GET',
      headers,
      ...(hasBody ? { body: Buffer.concat(chunks) } : {}),
    });

    let response: Response;
    if (url.pathname === '/mcp' || url.pathname.startsWith('/mcp/') || url.pathname === '/api/mcp') {
      response = await app.mcp(request);
    } else if (url.pathname === '/api/cron/digest') {
      response = await app.cron(request);
    } else if (url.pathname === '/') {
      response = app.health();
    } else {
      response = new Response('Not found', { status: 404 });
    }

    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) {
      for await (const chunk of response.body) res.write(chunk);
    }
    res.end();
  } catch (error) {
    console.error('[dev]', error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`snu-etl-connector: http://127.0.0.1:${port}/mcp`);
  console.log(`- eTL 주소: ${config.baseUrl}`);
  console.log(`- eTL 토큰: ${config.token ? '설정됨' : '없음 (ETL_TOKEN)'}`);
  console.log(`- 접속 비밀값: ${config.connectorSecret ? '설정됨' : '없음 또는 너무 짧음 (CONNECTOR_SECRET) → 모든 요청 거절'}`);
  console.log(`- 새 자료 저장소: ${config.store ? 'Upstash 연결됨' : '없음 (시각 기준으로만 판정)'}`);
});
