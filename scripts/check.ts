import { CanvasClient, CanvasError } from '../src/canvas.js';
import { loadConfig } from '../src/config.js';
import { listCourses, whatsNew } from '../src/etl.js';

// 내 토큰으로 eTL을 실제로 읽어 보는 점검 스크립트. `npm run check` (.env.local 의 ETL_TOKEN 사용).
// 결과는 이 터미널에만 출력되고 어디에도 저장하거나 보내지 않는다.
const config = loadConfig();
if (!config.token) {
  console.error('ETL_TOKEN이 없습니다. .env.example 을 .env.local 로 복사하고 토큰을 넣어 주세요.');
  process.exit(1);
}

const client = new CanvasClient({ baseUrl: config.baseUrl, token: config.token });
try {
  const all = await listCourses(client, { includePast: true });
  console.log(`수강 과목 ${all.length}개 (이번 학기로 판정: ${all.filter((course) => course.current).length}개)`);
  for (const course of all) console.log(`  ${course.current ? '●' : '○'} ${course.name}  [${course.term ?? '학기 정보 없음'}]`);

  const hours = Number(process.argv[2] ?? 72);
  const news = await whatsNew(client, { since: new Date(Date.now() - hours * 60 * 60 * 1000), daysAhead: 14 });
  console.log(`\n지난 ${hours}시간: ${news.summary}`);
  for (const item of news.new_announcements) console.log(`  [공지] ${item.course} · ${item.title} (${item.posted_kst})`);
  for (const item of news.new_materials) console.log(`  [자료] ${item.course} · ${item.title} (${item.appeared_kst}, ${item.reason})`);
  for (const item of news.new_assignments) console.log(`  [새 과제] ${item.course} · ${item.title} (마감 ${item.due_kst})`);
  for (const item of news.upcoming_deadlines) console.log(`  [마감] ${item.course} · ${item.title} (${item.due_kst})`);
  for (const item of news.overdue) console.log(`  [기한 지남] ${item.course} · ${item.title} (${item.due_kst})`);
  for (const note of news.notes) console.log(`  * ${note}`);
} catch (error) {
  console.error(error instanceof CanvasError ? `실패: ${error.message}` : error);
  process.exit(1);
}
