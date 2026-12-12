// 테스트용 가짜 eTL(Canvas). 실제 eTL에서 확인한 응답 형태를 그대로 흉내 낸다.

export const BASE = 'https://etl.test';
export const TOKEN = 'test-etl-token';
/** 테스트 기준 "지금": 2026-12-12 12:00 KST */
export const NOW = new Date('2026-12-12T03:00:00Z');

const iso = (offsetHours: number): string => new Date(NOW.getTime() + offsetHours * 3600_000).toISOString();

export interface FakeState {
  courses: Array<Record<string, unknown>>;
  announcements: Array<Record<string, unknown>>;
  planner: Array<Record<string, unknown>>;
  modules: Record<number, Array<Record<string, unknown>>>;
  /** 과목별 파일. null이면 파일 탭이 막힌 과목(401). */
  files: Record<number, Array<Record<string, unknown>> | null>;
  /** 파일 탭이 막힌 과목에서 개별 조회로만 볼 수 있는 파일. */
  hiddenFiles: Record<number, Array<Record<string, unknown>>>;
  /** 과목별 페이지 목록. 없으면 목록 API가 404 (페이지 탭이 꺼진 과목). */
  pages: Record<number, Array<Record<string, unknown>>>;
  /** 목록은 막혀 있어도 개별 조회로는 볼 수 있는 페이지. */
  hiddenPages: Record<number, Array<Record<string, unknown>>>;
  assignments: Record<string, Record<string, unknown>>;
}

export const COURSE_A = 1001; // 이번 학기, 파일 탭 열림
export const COURSE_B = 1002; // 이번 학기, 파일 탭 막힘
export const COURSE_OLD = 901; // 지난 학기
export const COURSE_SNUON = 950; // 학기 단위가 아닌 연간 과목

export function makeState(): FakeState {
  return {
    courses: [
      { id: COURSE_OLD, name: '지난 학기 과목', course_code: 'OLD', created_at: '2026-02-10T00:00:00Z', end_at: null, enrollment_term_id: 11, term: { name: '2026년 1학기', end_at: null } },
      { id: COURSE_A, name: '자료구조', course_code: 'DS', created_at: '2026-08-10T00:00:00Z', end_at: null, enrollment_term_id: 12, term: { name: '2026년 2학기', end_at: null } },
      { id: COURSE_B, name: '운영체제', course_code: 'OS', created_at: '2026-08-11T00:00:00Z', end_at: null, enrollment_term_id: 12, term: { name: '2026년 2학기', end_at: null } },
      { id: COURSE_SNUON, name: '온라인 교양', course_code: 'SNUON', created_at: '2026-02-12T00:00:00Z', end_at: null, enrollment_term_id: 13, term: { name: '2026년(SNUON)', end_at: null } },
    ],
    announcements: [
      { id: 5001, title: '기말고사 안내', message: '<p>기말고사는 <strong>12월 18일</strong>입니다.</p><p><a href="https://example.com/room">강의실 안내</a></p>', posted_at: iso(-3), context_code: `course_${COURSE_A}`, html_url: `${BASE}/courses/${COURSE_A}/discussion_topics/5001`, user_name: '김교수', read_state: 'unread', attachments: [] },
      { id: 5002, title: '지난주 공지', message: '<p>오래된 공지</p>', posted_at: iso(-24 * 5), context_code: `course_${COURSE_B}`, html_url: `${BASE}/courses/${COURSE_B}/discussion_topics/5002`, user_name: '이교수', read_state: 'read', attachments: [] },
      { id: 5003, title: '지난 학기 과목 공지', message: '<p>x</p>', posted_at: iso(-2), context_code: `course_${COURSE_OLD}`, html_url: `${BASE}/courses/${COURSE_OLD}/discussion_topics/5003`, user_name: '박교수', read_state: 'read', attachments: [] },
    ],
    planner: [
      { context_type: 'Course', course_id: COURSE_A, plannable_id: 7001, plannable_type: 'assignment', submissions: { submitted: false, excused: false, graded: false, late: false, missing: false }, plannable_date: iso(48), plannable: { id: 7001, title: '과제 3', created_at: iso(-5), points_possible: 100, due_at: iso(48) }, html_url: `/courses/${COURSE_A}/assignments/7001`, context_name: '자료구조' },
      { context_type: 'Course', course_id: COURSE_A, plannable_id: 7002, plannable_type: 'assignment', submissions: { submitted: true, excused: false, graded: false, late: false, missing: false }, plannable_date: iso(24), plannable: { id: 7002, title: '과제 2 (제출함)', created_at: iso(-200), points_possible: 50, due_at: iso(24) }, html_url: `/courses/${COURSE_A}/assignments/7002`, context_name: '자료구조' },
      { context_type: 'Course', course_id: COURSE_B, plannable_id: 7003, plannable_type: 'quiz', submissions: { submitted: false, excused: false, graded: false, late: false, missing: true }, plannable_date: iso(-30), plannable: { id: 7003, title: '퀴즈 5', created_at: iso(-300), points_possible: 10, due_at: iso(-30) }, html_url: `/courses/${COURSE_B}/quizzes/7003`, context_name: '운영체제' },
      { context_type: 'Course', course_id: COURSE_B, plannable_id: 7004, plannable_type: 'assignment', submissions: { submitted: false, excused: false, graded: false, late: false, missing: false }, plannable_date: iso(24 * 20), plannable: { id: 7004, title: '기말 프로젝트', created_at: iso(-400), points_possible: 200, due_at: iso(24 * 20) }, html_url: `/courses/${COURSE_B}/assignments/7004`, context_name: '운영체제' },
      { context_type: 'Course', course_id: COURSE_OLD, plannable_id: 7005, plannable_type: 'assignment', submissions: { submitted: false }, plannable_date: iso(10), plannable: { id: 7005, title: '지난 학기 과제', created_at: iso(-1), due_at: iso(10) }, html_url: `/courses/${COURSE_OLD}/assignments/7005`, context_name: '지난 학기 과목' },
      { context_type: 'Course', course_id: COURSE_A, plannable_id: 5001, plannable_type: 'announcement', submissions: false, plannable_date: iso(-3), plannable: { id: 5001, title: '기말고사 안내', created_at: iso(-3) }, html_url: `/courses/${COURSE_A}/discussion_topics/5001`, context_name: '자료구조' },
      { context_type: 'Course', course_id: COURSE_A, plannable_id: 8001, plannable_type: 'calendar_event', submissions: false, plannable_date: iso(30), plannable: { id: 8001, title: '보강 수업', created_at: iso(-50), start_at: iso(30), end_at: iso(32), location_name: '302동 105호' }, html_url: `${BASE}/calendar?event_id=8001&include_contexts=course_${COURSE_A}`, context_name: '자료구조' },
    ],
    modules: {
      [COURSE_A]: [
        {
          id: 301, name: '14주차',
          items: [
            { id: 40001, title: '14주차 슬라이드.pdf', type: 'File', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40001`, content_id: 60001, url: `${BASE}/api/v1/courses/${COURSE_A}/files/60001` },
            { id: 40002, title: '참고 링크', type: 'ExternalUrl', module_id: 301, html_url: `${BASE}/api/v1/courses/${COURSE_A}/module_item_redirect/40002`, external_url: 'https://example.com/ref', new_tab: true },
            { id: 40003, title: '14주차 강의 영상', type: 'ExternalTool', module_id: 301, html_url: `${BASE}/courses/${COURSE_A}/modules/items/40003`, content_id: 48, external_url: `${BASE}/learningx/lti/lecture_attendance/items/view/1` },
            { id: 40004, title: '구분선', type: 'SubHeader', module_id: 301 },
          ],
        },
        {
          id: 300, name: '13주차',
          items: [
            { id: 39001, title: '13주차 슬라이드.pdf', type: 'File', module_id: 300, html_url: `${BASE}/courses/${COURSE_A}/modules/items/39001`, content_id: 59001, url: `${BASE}/api/v1/courses/${COURSE_A}/files/59001` },
          ],
        },
      ],
      [COURSE_B]: [
        {
          id: 401, name: '14주차',
          items: [
            { id: 41001, title: 'ch14.pdf', type: 'File', module_id: 401, html_url: `${BASE}/courses/${COURSE_B}/modules/items/41001`, content_id: 61001, url: `${BASE}/api/v1/courses/${COURSE_B}/files/61001` },
            { id: 41000, title: 'ch13.pdf', type: 'File', module_id: 401, html_url: `${BASE}/courses/${COURSE_B}/modules/items/41000`, content_id: 58001, url: `${BASE}/api/v1/courses/${COURSE_B}/files/58001` },
          ],
        },
      ],
      [COURSE_SNUON]: [],
      [COURSE_OLD]: [],
    },
    files: {
      [COURSE_A]: [
        { id: 60001, display_name: '14주차 슬라이드.pdf', filename: 'w14.pdf', 'content-type': 'application/pdf', size: 123456, created_at: iso(-6), updated_at: iso(-6) },
        { id: 59001, display_name: '13주차 슬라이드.pdf', filename: 'w13.pdf', 'content-type': 'application/pdf', size: 99999, created_at: iso(-24 * 8), updated_at: iso(-24 * 8) },
        { id: 60002, display_name: '기출문제.zip', filename: 'past.zip', 'content-type': 'application/zip', size: 5000, created_at: iso(-2), updated_at: iso(-2) },
      ],
      [COURSE_B]: null,
      [COURSE_SNUON]: [],
      [COURSE_OLD]: [],
    },
    hiddenFiles: {
      [COURSE_B]: [
        { id: 61001, display_name: 'ch14.pdf', filename: 'ch14.pdf', 'content-type': 'application/pdf', size: 2222, created_at: iso(-10), updated_at: iso(-10) },
        { id: 58001, display_name: 'ch13.pdf', filename: 'ch13.pdf', 'content-type': 'application/pdf', size: 1111, created_at: iso(-24 * 9), updated_at: iso(-24 * 9) },
      ],
    },
    pages: {},
    hiddenPages: {},
    assignments: {
      [`${COURSE_A}/7001`]: { id: 7001, name: '과제 3', description: '<p>연결 리스트를 구현하세요.</p><ul><li>C++</li><li>보고서 포함</li></ul>', due_at: iso(48), unlock_at: null, lock_at: null, points_possible: 100, submission_types: ['online_upload'], html_url: `${BASE}/courses/${COURSE_A}/assignments/7001`, submission: { workflow_state: 'unsubmitted', submitted_at: null, grade: null, score: null, late: false, missing: false } },
    },
  };
}

export interface FakeCanvas {
  fetch: typeof fetch;
  state: FakeState;
  /** 받은 요청 경로(쿼리 제외) 기록. */
  calls: string[];
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const UNAUTHORIZED = { status: '권한이 없음', errors: [{ message: '사용자에게 이 동작을 수행할 권한이 없음' }] };
const NOT_FOUND = { errors: [{ message: 'The specified resource does not exist.' }] };

/** 가짜 eTL을 만든다. pageSize를 주면 과목 목록을 그 크기로 나눠 Link 헤더로 이어 준다. */
export function createFakeCanvas(options: { state?: FakeState; pageSize?: number; filePageSize?: number } = {}): FakeCanvas {
  const state = options.state ?? makeState();
  const calls: string[] = [];

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
    const method = init?.method ?? 'GET';
    if (url.origin !== BASE) throw new Error(`예상하지 못한 주소로 요청: ${url.origin}`);
    if (method !== 'GET') return json({ errors: [{ message: 'read only' }] }, 405);
    calls.push(url.pathname);

    const auth = new Headers(init?.headers).get('authorization');
    if (auth !== `Bearer ${TOKEN}`) {
      return json({ errors: [{ message: 'Invalid access token.' }] }, 401, { 'WWW-Authenticate': 'Bearer realm="canvas-lms"' });
    }

    const path = url.pathname;
    if (path === '/api/v1/courses') {
      if (!options.pageSize) return json(state.courses);
      const page = Number(url.searchParams.get('page') ?? 1);
      const start = (page - 1) * options.pageSize;
      const slice = state.courses.slice(start, start + options.pageSize);
      const headers: Record<string, string> = {};
      if (start + options.pageSize < state.courses.length) {
        const next = new URL(url);
        next.searchParams.set('page', String(page + 1));
        headers.Link = `<${url.toString()}>; rel="current", <${next.toString()}>; rel="next"`;
      }
      return json(slice, 200, headers);
    }
    if (path === '/api/v1/announcements') {
      const codes = url.searchParams.getAll('context_codes[]');
      const start = new Date(url.searchParams.get('start_date') ?? 0).getTime();
      const end = new Date(url.searchParams.get('end_date') ?? '2100-01-01').getTime();
      return json(
        state.announcements.filter((item) => {
          const posted = new Date(item.posted_at as string).getTime();
          return codes.includes(item.context_code as string) && posted >= start && posted <= end;
        }),
      );
    }
    if (path === '/api/v1/planner/items') {
      const start = new Date(url.searchParams.get('start_date') ?? 0).getTime();
      const end = new Date(url.searchParams.get('end_date') ?? '2100-01-01').getTime();
      return json(
        state.planner.filter((item) => {
          const at = new Date(item.plannable_date as string).getTime();
          return at >= start && at <= end;
        }),
      );
    }

    let match = /^\/api\/v1\/courses\/(\d+)\/modules$/.exec(path);
    if (match) {
      const modules = state.modules[Number(match[1])];
      return modules ? json(modules) : json(NOT_FOUND, 404);
    }
    match = /^\/api\/v1\/courses\/(\d+)\/files$/.exec(path);
    if (match) {
      const files = state.files[Number(match[1])];
      if (files === undefined) return json(NOT_FOUND, 404);
      if (files === null) return json(UNAUTHORIZED, 401);
      const sorted = [...files].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      if (!options.filePageSize) return json(sorted);
      const page = Number(url.searchParams.get('page') ?? 1);
      const start = (page - 1) * options.filePageSize;
      const headers: Record<string, string> = {};
      if (start + options.filePageSize < sorted.length) {
        const next = new URL(url);
        next.searchParams.set('page', String(page + 1));
        headers.Link = `<${next.toString()}>; rel="next"`;
      }
      return json(sorted.slice(start, start + options.filePageSize), 200, headers);
    }
    match = /^\/api\/v1\/courses\/(\d+)\/files\/(\d+)$/.exec(path);
    if (match) {
      const courseId = Number(match[1]);
      const pool = [...(state.files[courseId] ?? []), ...(state.hiddenFiles[courseId] ?? [])];
      const file = pool.find((entry) => entry.id === Number(match?.[2]));
      return file ? json(file) : json(NOT_FOUND, 404);
    }
    match = /^\/api\/v1\/courses\/(\d+)\/pages$/.exec(path);
    if (match) {
      const pages = state.pages[Number(match[1])];
      if (!pages) return json(NOT_FOUND, 404);
      return json([...pages].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))));
    }
    match = /^\/api\/v1\/courses\/(\d+)\/pages\/([^/]+)$/.exec(path);
    if (match) {
      const courseId = Number(match[1]);
      const slug = decodeURIComponent(match[2] ?? '');
      const page = [...(state.pages[courseId] ?? []), ...(state.hiddenPages[courseId] ?? [])].find((entry) => entry.url === slug);
      return page ? json(page) : json(NOT_FOUND, 404);
    }
    match = /^\/api\/v1\/courses\/(\d+)\/assignments\/(\d+)$/.exec(path);
    if (match) {
      const assignment = state.assignments[`${match[1]}/${match[2]}`];
      return assignment ? json(assignment) : json(NOT_FOUND, 404);
    }
    return json(NOT_FOUND, 404);
  };

  return { fetch: handler as typeof fetch, state, calls };
}
