import { getApp } from '../../src/http.js';

export const config = { maxDuration: 60 };

// Vercel 크론이 매일 한 번 부른다 (vercel.json의 crons). 새 자료 색인을 갱신하고, 설정돼 있으면 요약 메일을 보낸다.
export default {
  fetch(request: Request): Promise<Response> {
    return getApp().cron(request);
  },
};
