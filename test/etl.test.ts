import { describe, expect, it } from 'vitest';

import { CanvasClient, CanvasError } from '../src/canvas.js';
import {
  getAnnouncements,
  getAssignment,
  getCourseMaterials,
  getDeadlines,
  listCourses,
  whatsNew,
} from '../src/etl.js';
import { MemoryStore } from '../src/state.js';
import { BASE, COURSE_A, COURSE_B, COURSE_OLD, COURSE_SNUON, NOW, TOKEN, createFakeCanvas } from './fake-canvas.js';

const HOUR = 3600_000;

function setup(options: Parameters<typeof createFakeCanvas>[0] = {}) {
  const fake = createFakeCanvas(options);
  const client = new CanvasClient({ baseUrl: BASE, token: TOKEN, fetchImpl: fake.fetch });
  return { fake, client };
}

describe('listCourses', () => {
  it('이번 학기 과목과 연간 과목만 고르고 지난 학기 과목은 뺀다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    expect(courses.map((course) => course.id).sort()).toEqual([COURSE_SNUON, COURSE_A, COURSE_B].sort());
    expect(courses.every((course) => course.current)).toBe(true);
  });

  it('include_past로 지난 학기 과목도 돌려주되 current=false로 표시한다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { includePast: true, now: NOW });
    expect(courses).toHaveLength(4);
    expect(courses.find((course) => course.id === COURSE_OLD)?.current).toBe(false);
    expect(courses[courses.length - 1]?.id).toBe(COURSE_OLD);
  });

  it('종료일이 지난 과목은 같은 학기여도 뺀다', async () => {
    const { fake, client } = setup();
    const course = fake.state.courses.find((entry) => entry.id === COURSE_B);
    if (course) course.end_at = new Date(NOW.getTime() - 60 * 24 * HOUR).toISOString();
    const courses = await listCourses(client, { now: NOW });
    expect(courses.map((entry) => entry.id)).not.toContain(COURSE_B);
  });

  it('Link 헤더를 따라 여러 페이지를 읽는다', async () => {
    const { fake, client } = setup({ pageSize: 2 });
    const courses = await listCourses(client, { includePast: true, now: NOW });
    expect(courses).toHaveLength(4);
    expect(fake.calls.filter((path) => path === '/api/v1/courses')).toHaveLength(2);
  });

  it('토큰이 틀리면 토큰을 다시 발급하라는 오류를 낸다', async () => {
    const fake = createFakeCanvas();
    const client = new CanvasClient({ baseUrl: BASE, token: 'wrong', fetchImpl: fake.fetch });
    const error = await listCourses(client, { now: NOW }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CanvasError);
    expect((error as CanvasError).kind).toBe('unauthenticated');
    expect((error as CanvasError).message).toContain('ETL_TOKEN');
    expect((error as CanvasError).message).not.toContain('wrong');
  });
});

describe('getAnnouncements', () => {
  it('기간 안의 공지를 본문 텍스트와 함께 돌려준다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const items = await getAnnouncements(client, courses, { since: new Date(NOW.getTime() - 24 * HOUR), until: NOW });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 5001, course: '자료구조', author: '김교수', unread: true });
    expect(items[0]?.body).toBe('기말고사는 12월 18일입니다.\n강의실 안내 (https://example.com/room)');
    expect(items[0]?.posted_kst).toContain('12월 12일');
  });

  it('기간을 늘리면 오래된 공지도 최신순으로 나온다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const items = await getAnnouncements(client, courses, { since: new Date(NOW.getTime() - 7 * 24 * HOUR), until: NOW, bodyChars: 0 });
    expect(items.map((item) => item.id)).toEqual([5001, 5002]);
    expect(items[0]).not.toHaveProperty('body');
  });
});

describe('getDeadlines', () => {
  it('다가오는 미제출 마감, 기한 지난 미제출, 일정을 나눠 준다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const result = await getDeadlines(client, courses, { daysAhead: 14, now: NOW });
    expect(result.upcoming.map((item) => item.id)).toEqual([7001]);
    expect(result.upcoming[0]).toMatchObject({ kind: 'assignment', course: '자료구조', submitted: false, points: 100 });
    expect(result.upcoming[0]?.url).toBe(`${BASE}/courses/${COURSE_A}/assignments/7001`);
    expect(result.overdue.map((item) => item.id)).toEqual([7003]);
    expect(result.overdue[0]?.kind).toBe('quiz');
    expect(result.events.map((event) => event.id)).toEqual([8001]);
    expect(result.events[0]?.location).toBe('302동 105호');
  });

  it('include_submitted면 제출한 과제도 마감순으로 포함한다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const result = await getDeadlines(client, courses, { daysAhead: 14, includeSubmitted: true, now: NOW });
    expect(result.upcoming.map((item) => item.id)).toEqual([7002, 7001]);
  });
});

describe('getCourseMaterials', () => {
  it('모듈별 자료와 모듈에 없는 파일을 돌려준다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const course = courses.find((entry) => entry.id === COURSE_A);
    if (!course) throw new Error('course missing');
    const result = await getCourseMaterials(client, course);
    expect(result.files_tab_accessible).toBe(true);
    expect(result.modules.map((module) => module.name)).toEqual(['14주차', '13주차']);
    expect(result.modules[0]?.items.map((item) => item.kind)).toEqual(['file', 'link', 'lecture']);
    expect(result.modules[0]?.items[0]?.file?.size).toBe(123456);
    expect(result.modules[0]?.items[1]?.url).toBe('https://example.com/ref');
    expect(result.other_files.map((file) => file.title)).toEqual(['기출문제.zip']);
  });

  it('파일 탭이 막힌 과목도 모듈 목록은 돌려준다', async () => {
    const { client } = setup();
    const courses = await listCourses(client, { now: NOW });
    const course = courses.find((entry) => entry.id === COURSE_B);
    if (!course) throw new Error('course missing');
    const result = await getCourseMaterials(client, course);
    expect(result.files_tab_accessible).toBe(false);
    expect(result.modules[0]?.items.map((item) => item.title)).toEqual(['ch14.pdf', 'ch13.pdf']);
    expect(result.other_files).toEqual([]);
  });
});

describe('getAssignment', () => {
  it('설명을 텍스트로 바꾸고 제출 상태를 준다', async () => {
    const { client } = setup();
    const result = await getAssignment(client, COURSE_A, 7001);
    expect(result.description).toBe('연결 리스트를 구현하세요.\n\n- C++\n- 보고서 포함');
    expect(result).toMatchObject({ title: '과제 3', submitted: false, points: 100, submission_types: ['online_upload'] });
  });

  it('없는 과제는 not_found 오류', async () => {
    const { client } = setup();
    const error = await getAssignment(client, COURSE_A, 1).catch((caught: unknown) => caught);
    expect((error as CanvasError).kind).toBe('not_found');
  });
});

describe('whatsNew', () => {
  it('저장소 없이: 시각 기준으로 새 공지·자료·과제와 마감을 모은다', async () => {
    const { client } = setup();
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
    expect(news.summary).toBe('새 공지 1건, 새 자료 3건, 새 과제 1건, 7일 내 마감 1건, 기한 지난 미제출 1건');
    expect(news.new_materials.map((item) => item.title)).toEqual(['기출문제.zip', '14주차 슬라이드.pdf', 'ch14.pdf']);
    expect(news.new_materials.map((item) => item.reason)).toEqual(['created', 'created', 'created']);
    expect(news.new_materials[2]).toMatchObject({ course: '운영체제', module: '14주차', kind: 'file' });
    expect(news.new_assignments.map((item) => item.id)).toEqual([7001]);
    expect(news.upcoming_deadlines.map((item) => item.id)).toEqual([7001]);
    expect(news.overdue.map((item) => item.id)).toEqual([7003]);
    expect(news.upcoming_events.map((event) => event.id)).toEqual([8001]);
    expect(news.tracking).toBe('timestamps_only');
    expect(news.notes.join(' ')).toContain('2개');
    expect(news.checked_at).toBe(NOW.toISOString());
  });

  it('파일 탭이 막힌 과목은 최신 파일부터 확인하다가 오래된 파일에서 멈춘다', async () => {
    const { fake, client } = setup();
    // 오래된 파일을 많이 추가해도 조회는 첫 묶음(5개)에서 끝나야 한다.
    const module = fake.state.modules[COURSE_B]?.[0];
    const items = module?.items as Array<Record<string, unknown>>;
    for (let i = 0; i < 20; i++) {
      items.push({ id: 30000 + i, title: `old-${i}.pdf`, type: 'File', module_id: 401, html_url: `${BASE}/x`, content_id: 50000 + i });
      fake.state.hiddenFiles[COURSE_B]?.push({ id: 50000 + i, display_name: `old-${i}.pdf`, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' });
    }
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
    expect(news.new_materials.map((item) => item.title)).toContain('ch14.pdf');
    const lookups = fake.calls.filter((path) => new RegExp(`^/api/v1/courses/${COURSE_B}/files/\\d+$`).test(path));
    expect(lookups).toHaveLength(5);
  });

  it('저장소가 있으면 올린 시각이 없는 강의 영상·미리 올려 둔 파일도 처음 보인 때로 잡는다', async () => {
    const { fake, client } = setup();
    const store = new MemoryStore();
    const stateKey = 'test-key';

    const first = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW, store, stateKey });
    expect(first.tracking).toBe('first_seen_index');
    // 첫 실행에서는 기존 항목을 새 자료로 쏟아내지 않고, 시각으로 확인되는 것만 알린다.
    expect(first.new_materials).toHaveLength(3);
    expect(first.notes.join(' ')).not.toContain('저장소(Upstash)');

    // 그 뒤 교수자가 강의 영상 항목을 추가하고, 한 달 전에 올려 둔 파일을 공개했다.
    (fake.state.modules[COURSE_A]?.[0]?.items as Array<Record<string, unknown>>).push({
      id: 40010, title: '15주차 강의 영상', type: 'ExternalTool', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40010`, content_id: 48,
    });
    (fake.state.modules[COURSE_B]?.[0]?.items as Array<Record<string, unknown>>).push({
      id: 41002, title: '기말 대비 자료.pdf', type: 'File', module_id: 401, html_url: `${BASE}/courses/${COURSE_B}/modules/items/41002`, content_id: 57000,
    });
    fake.state.hiddenFiles[COURSE_B]?.push({ id: 57000, display_name: '기말 대비 자료.pdf', size: 777, created_at: '2026-11-10T00:00:00Z', updated_at: '2026-11-10T00:00:00Z' });

    const later = new Date(NOW.getTime() + 2 * HOUR);
    const second = await whatsNew(client, { since: new Date(first.checked_at), now: later, store, stateKey });
    expect(second.new_materials.map((item) => [item.title, item.kind, item.reason]).sort()).toEqual(
      [
        ['15주차 강의 영상', 'lecture', 'first_seen'],
        ['기말 대비 자료.pdf', 'file', 'first_seen'],
      ].sort(),
    );
    expect(second.new_materials.every((item) => item.appeared_at === later.toISOString())).toBe(true);

    // 직전 확인 시각을 since로 넘기면 같은 항목이 다시 나오지 않는다.
    const third = await whatsNew(client, { since: new Date(second.checked_at), now: new Date(later.getTime() + HOUR), store, stateKey });
    expect(third.new_materials).toEqual([]);

    // 하지만 더 넓은 기간으로 물으면 (예: 다른 비서가 지난 24시간을 물을 때) 여전히 보인다.
    const wide = await whatsNew(client, { since: new Date(later.getTime() - 24 * HOUR), now: new Date(later.getTime() + HOUR), store, stateKey });
    expect(wide.new_materials.map((item) => item.title)).toEqual(expect.arrayContaining(['15주차 강의 영상', '기말 대비 자료.pdf']));
  });

  it('파일 목록은 기준 시각보다 오래된 파일이 나오는 페이지까지만 읽는다', async () => {
    const { fake, client } = setup({ filePageSize: 2 });
    for (let i = 0; i < 9; i++) {
      fake.state.files[COURSE_A]?.push({ id: 52000 + i, display_name: `old-${i}.pdf`, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z' });
    }
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
    // 새 파일 2개(기출문제.zip, 14주차 슬라이드.pdf)가 첫 페이지, 둘째 페이지에서 오래된 파일을 만나 멈춘다.
    expect(news.new_materials.map((item) => item.title)).toEqual(['기출문제.zip', '14주차 슬라이드.pdf', 'ch14.pdf']);
    expect(fake.calls.filter((path) => path === `/api/v1/courses/${COURSE_A}/files`)).toHaveLength(2);
  });

  it('페이지: 목록이 열려 있으면 새로 만들거나 고친 페이지를 모듈 이름과 함께 알린다', async () => {
    const { fake, client } = setup();
    (fake.state.modules[COURSE_A]?.[0]?.items as Array<Record<string, unknown>>).push(
      { id: 40020, title: '15주차 안내', type: 'Page', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40020`, page_url: 'week-15', url: `${BASE}/api/v1/courses/${COURSE_A}/pages/week-15` },
      { id: 40021, title: '강의계획 (수정됨)', type: 'Page', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40021`, page_url: 'syllabus', url: `${BASE}/api/v1/courses/${COURSE_A}/pages/syllabus` },
    );
    fake.state.pages[COURSE_A] = [
      { url: 'week-15', title: '15주차 안내', created_at: new Date(NOW.getTime() - 4 * HOUR).toISOString(), updated_at: new Date(NOW.getTime() - 4 * HOUR).toISOString(), html_url: `${BASE}/courses/${COURSE_A}/pages/week-15` },
      { url: 'syllabus', title: '강의계획 (수정됨)', created_at: '2026-09-01T00:00:00Z', updated_at: new Date(NOW.getTime() - 1 * HOUR).toISOString(), html_url: `${BASE}/courses/${COURSE_A}/pages/syllabus` },
      { url: 'old', title: '오래된 페이지', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-02T00:00:00Z', html_url: `${BASE}/courses/${COURSE_A}/pages/old` },
    ];
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
    const pages = news.new_materials.filter((item) => item.kind === 'page');
    expect(pages.map((item) => [item.title, item.reason, item.module])).toEqual([
      ['강의계획 (수정됨)', 'updated', '14주차'],
      ['15주차 안내', 'created', '14주차'],
    ]);
  });

  it('페이지: 목록이 막힌 과목은 최근에 추가된 항목 몇 개만 직접 읽는다', async () => {
    const { fake, client } = setup();
    const items = fake.state.modules[COURSE_B]?.[0]?.items as Array<Record<string, unknown>>;
    fake.state.hiddenPages[COURSE_B] = [];
    for (let i = 0; i < 8; i++) {
      const fresh = i === 7; // id가 가장 큰 항목만 새 페이지
      items.push({ id: 42000 + i, title: `세미나 ${i}`, type: 'Page', module_id: 401, html_url: `${BASE}/courses/${COURSE_B}/modules/items/${42000 + i}`, page_url: `seminar-${i}`, url: `${BASE}/api/v1/courses/${COURSE_B}/pages/seminar-${i}` });
      const at = fresh ? new Date(NOW.getTime() - 2 * HOUR).toISOString() : '2026-10-01T00:00:00Z';
      fake.state.hiddenPages[COURSE_B]?.push({ url: `seminar-${i}`, title: `세미나 ${i}`, created_at: at, updated_at: at, html_url: `${BASE}/courses/${COURSE_B}/pages/seminar-${i}` });
    }
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW });
    expect(news.new_materials.filter((item) => item.kind === 'page').map((item) => item.title)).toEqual(['세미나 7']);
    const lookups = fake.calls.filter((path) => path.startsWith(`/api/v1/courses/${COURSE_B}/pages/`));
    expect(lookups).toHaveLength(5);
  });

  it('저장소가 있으면 새 페이지를 한 번만 알린다 (처음 보임과 생성 시각이 겹쳐도)', async () => {
    const { fake, client } = setup();
    const store = new MemoryStore();
    const first = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW, store, stateKey: 'k' });
    const later = new Date(NOW.getTime() + 2 * HOUR);
    (fake.state.modules[COURSE_A]?.[0]?.items as Array<Record<string, unknown>>).push({
      id: 40030, title: '기말 안내', type: 'Page', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40030`, page_url: 'final', url: `${BASE}/api/v1/courses/${COURSE_A}/pages/final`,
    });
    fake.state.pages[COURSE_A] = [
      { url: 'final', title: '기말 안내', created_at: new Date(NOW.getTime() + HOUR).toISOString(), updated_at: new Date(NOW.getTime() + HOUR).toISOString(), html_url: `${BASE}/courses/${COURSE_A}/pages/final` },
    ];
    const second = await whatsNew(client, { since: new Date(first.checked_at), now: later, store, stateKey: 'k' });
    expect(second.new_materials.filter((item) => item.title === '기말 안내')).toHaveLength(1);
  });

  it('저장소가 고장 나도 시각 기준으로 계속 동작하고 그 사실을 알린다', async () => {
    const { client } = setup();
    const broken = {
      get: async () => {
        throw new Error('down');
      },
      set: async () => {
        throw new Error('down');
      },
    };
    const news = await whatsNew(client, { since: new Date(NOW.getTime() - 24 * HOUR), now: NOW, store: broken, stateKey: 'k' });
    expect(news.tracking).toBe('timestamps_only');
    expect(news.new_materials).toHaveLength(3);
    expect(news.notes.join(' ')).toContain('저장소를 읽지 못해');
  });
});
