import { CanvasClient, CanvasError, mapLimit } from './canvas.js';
import { SeenIndex, type StateStore } from './state.js';
import { formatKst, htmlToText, toDate } from './text.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 종강일이 지나도 이 기간 동안은 "이번 학기 과목"으로 본다 (기말·성적 공지 때문). */
const COURSE_END_GRACE_MS = 30 * DAY_MS;
/** 파일 탭이 막힌 과목에서 파일 정보를 하나씩 읽을 때의 상한과 한 번에 읽는 개수. */
const MAX_FILE_LOOKUPS_PER_COURSE = 30;
const FILE_LOOKUP_BATCH = 5;
/** 페이지 목록이 막힌 과목에서 직접 읽어 볼 최근 페이지 항목 수. */
const PAGE_LOOKUPS_PER_COURSE = 5;

// ───────────── eTL(Canvas) 응답 형태 (쓰는 필드만) ─────────────

interface RawCourse {
  id: number;
  name?: string;
  course_code?: string;
  created_at?: string | null;
  end_at?: string | null;
  enrollment_term_id?: number;
  term?: { name?: string | null; end_at?: string | null };
  access_restricted_by_date?: boolean;
}

interface RawAnnouncement {
  id: number;
  title?: string;
  message?: string | null;
  posted_at?: string | null;
  delayed_post_at?: string | null;
  created_at?: string | null;
  context_code?: string;
  html_url?: string;
  user_name?: string | null;
  author?: { display_name?: string };
  read_state?: string;
  attachments?: Array<{ display_name?: string; filename?: string }>;
}

interface RawSubmissionFlags {
  submitted?: boolean;
  excused?: boolean;
  graded?: boolean;
  late?: boolean;
  missing?: boolean;
}

interface RawPlannerItem {
  course_id?: number;
  plannable_id: number;
  plannable_type: string;
  plannable_date?: string | null;
  submissions?: false | RawSubmissionFlags | null;
  plannable?: {
    title?: string;
    created_at?: string | null;
    points_possible?: number | null;
    due_at?: string | null;
    todo_date?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    location_name?: string | null;
  };
  html_url?: string;
  context_name?: string;
}

interface RawModuleItem {
  id: number;
  title?: string;
  type: string;
  html_url?: string;
  content_id?: number;
  external_url?: string;
  /** Page 항목: 페이지 API 주소와 슬러그. */
  url?: string;
  page_url?: string;
}

interface RawModule {
  id: number;
  name?: string;
  items?: RawModuleItem[];
  items_url?: string;
}

interface RawFile {
  id: number;
  display_name?: string;
  filename?: string;
  'content-type'?: string;
  size?: number;
  created_at?: string | null;
  updated_at?: string | null;
  modified_at?: string | null;
}

interface RawPage {
  url?: string;
  title?: string;
  created_at?: string | null;
  updated_at?: string | null;
  html_url?: string;
}

interface RawAssignment {
  id: number;
  name?: string;
  description?: string | null;
  due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  points_possible?: number | null;
  submission_types?: string[];
  html_url?: string;
  locked_for_user?: boolean;
  submission?: {
    workflow_state?: string;
    submitted_at?: string | null;
    grade?: string | null;
    score?: number | null;
    late?: boolean;
    missing?: boolean;
    excused?: boolean | null;
  } | null;
}

// ───────────── 도구가 돌려주는 형태 ─────────────

export interface Course {
  id: number;
  name: string;
  code: string | null;
  term: string | null;
  /** 이번 학기 과목인지 (추정). */
  current: boolean;
  url: string;
}

export interface Announcement {
  id: number;
  course_id: number | null;
  course: string | null;
  title: string;
  posted_at: string | null;
  posted_kst: string | null;
  author: string | null;
  unread: boolean;
  url: string | null;
  body?: string;
  attachments?: string[];
}

export type DeadlineKind = 'assignment' | 'quiz' | 'discussion';

export interface Deadline {
  kind: DeadlineKind;
  id: number;
  course_id: number | null;
  course: string | null;
  title: string;
  due_at: string | null;
  due_kst: string | null;
  submitted: boolean;
  graded: boolean;
  missing: boolean;
  late: boolean;
  points: number | null;
  created_at: string | null;
  url: string | null;
}

export interface CalendarEvent {
  id: number;
  course_id: number | null;
  course: string | null;
  title: string;
  start_at: string | null;
  start_kst: string | null;
  end_at: string | null;
  location: string | null;
  url: string | null;
}

export type MaterialKind = 'file' | 'page' | 'link' | 'lecture' | 'assignment' | 'quiz' | 'discussion' | 'other';

export interface FileInfo {
  size: number | null;
  content_type: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface Material {
  course_id: number;
  course: string;
  module: string | null;
  title: string;
  kind: MaterialKind;
  url: string | null;
  /** 새로 올라왔다고 판단한 근거. first_seen=처음 보임, created=새로 생성, updated=내용 수정 */
  reason: 'first_seen' | 'created' | 'updated';
  appeared_at: string;
  appeared_kst: string | null;
  file?: FileInfo;
}

export interface NewMaterials {
  materials: Material[];
  tracking: 'first_seen_index' | 'timestamps_only';
  notes: string[];
}

export interface CourseMaterials {
  course: { id: number; name: string };
  files_tab_accessible: boolean;
  modules: Array<{
    name: string;
    items: Array<{ title: string; kind: MaterialKind; url: string | null; file?: FileInfo }>;
  }>;
  /** 모듈에 걸려 있지 않은 파일 (파일 탭이 열려 있을 때만). */
  other_files: Array<{ title: string; url: string | null; file: FileInfo }>;
}

export interface AssignmentDetail {
  id: number;
  course_id: number;
  title: string;
  description: string;
  due_at: string | null;
  due_kst: string | null;
  available_from: string | null;
  locks_at: string | null;
  points: number | null;
  submission_types: string[];
  submitted: boolean;
  submitted_at: string | null;
  grade: string | null;
  score: number | null;
  late: boolean;
  missing: boolean;
  url: string | null;
}

export interface WhatsNew {
  checked_at: string;
  checked_kst: string | null;
  since: string;
  since_kst: string | null;
  summary: string;
  courses: Array<{ id: number; name: string }>;
  new_announcements: Announcement[];
  new_materials: Material[];
  new_assignments: Deadline[];
  upcoming_deadlines: Deadline[];
  overdue: Deadline[];
  upcoming_events: CalendarEvent[];
  tracking: NewMaterials['tracking'];
  notes: string[];
}

// ───────────── 과목 ─────────────

/** 볼 권한이 없거나 없는 항목이면 null, 그 밖의 오류는 그대로 던진다. */
async function softFail<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof CanvasError && (error.kind === 'forbidden' || error.kind === 'not_found')) return null;
    throw error;
  }
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const SEMESTER_TERM = /학기|계절|semester|spring|summer|fall|autumn|winter/i;
const termYear = (name: string | null | undefined): string | undefined => /20\d\d/.exec(name ?? '')?.[0];

/**
 * 수강 중인 과목 목록. 서울대 eTL은 지난 학기 과목도 "활성"으로 남겨 두고 학기 종료일도 비워 두기 때문에
 * 이번 학기 과목을 이렇게 추정한다:
 *  1) 과목(또는 학기)에 종료일이 있으면 그 날짜로 판단한다.
 *  2) 없으면, 가장 최근에 개설된 과목과 같은 학기인 과목을 이번 학기로 본다.
 *  3) "2026년(SNUON)"처럼 학기 단위가 아닌 과목은 연도가 같거나 연도 표기가 없으면 포함한다.
 */
export async function listCourses(
  client: CanvasClient,
  options: { includePast?: boolean; now?: Date } = {},
): Promise<Course[]> {
  let raw: RawCourse[];
  try {
    raw = await client.getAll<RawCourse>('/api/v1/courses', { enrollment_state: 'active', include: ['term'] });
  } catch (error) {
    // 내 과목 목록은 누구나 볼 수 있으므로, 여기서 권한 오류가 나면 토큰 문제다.
    if (error instanceof CanvasError && error.status === 401 && error.kind !== 'unauthenticated') {
      throw new CanvasError(
        'eTL 토큰이 잘못됐거나 만료됐습니다. eTL 설정에서 새 액세스 토큰을 발급해 ETL_TOKEN을 바꿔 주세요.',
        'unauthenticated',
        401,
        error.path,
      );
    }
    throw error;
  }
  const usable = raw.filter((course) => course.name && !course.access_restricted_by_date);
  const now = (options.now ?? new Date()).getTime();

  let latest: RawCourse | undefined;
  let latestCreated = -Infinity;
  for (const course of usable) {
    const created = toDate(course.created_at)?.getTime();
    if (created !== undefined && created > latestCreated) {
      latestCreated = created;
      latest = course;
    }
  }
  const latestTermId = latest?.enrollment_term_id;
  const latestYear = termYear(latest?.term?.name);

  const courses: Course[] = usable.map((course) => {
    const end = toDate(course.end_at) ?? toDate(course.term?.end_at);
    const termName = course.term?.name ?? '';
    let current: boolean;
    if (end) {
      current = end.getTime() + COURSE_END_GRACE_MS >= now;
    } else if (latestTermId === undefined || course.enrollment_term_id === latestTermId) {
      current = true;
    } else if (!SEMESTER_TERM.test(termName)) {
      const year = termYear(termName);
      current = year === undefined || latestYear === undefined || year >= latestYear;
    } else {
      current = false;
    }
    return {
      id: course.id,
      name: course.name ?? '',
      code: course.course_code ?? null,
      term: course.term?.name ?? null,
      current,
      url: `${client.baseUrl}/courses/${course.id}`,
    };
  });

  // 방학처럼 이번 학기 과목이 하나도 안 잡히면 전부 보여 준다.
  if (!courses.some((course) => course.current)) {
    for (const course of courses) course.current = true;
  }
  courses.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name, 'ko'));
  return options.includePast ? courses : courses.filter((course) => course.current);
}

// ───────────── 공지 ─────────────

export async function getAnnouncements(
  client: CanvasClient,
  courses: readonly Course[],
  options: { since: Date; until?: Date; limit?: number; bodyChars?: number },
): Promise<Announcement[]> {
  if (courses.length === 0) return [];
  const until = options.until ?? new Date();
  const byId = new Map(courses.map((course) => [course.id, course]));
  const lists = await mapLimit(chunk(courses, 10), 3, (group) =>
    client.getAll<RawAnnouncement>(
      '/api/v1/announcements',
      {
        context_codes: group.map((course) => `course_${course.id}`),
        start_date: options.since.toISOString(),
        end_date: until.toISOString(),
        per_page: 50,
      },
      200,
    ),
  );

  const bodyChars = options.bodyChars ?? 1200;
  const announcements = lists.flat().map((raw): Announcement => {
    const courseId = Number(/^course_(\d+)$/.exec(raw.context_code ?? '')?.[1]) || null;
    const posted = raw.posted_at ?? raw.delayed_post_at ?? raw.created_at ?? null;
    const attachments = (raw.attachments ?? [])
      .map((file) => file.display_name ?? file.filename ?? '')
      .filter((name) => name !== '');
    return {
      id: raw.id,
      course_id: courseId,
      course: (courseId !== null ? byId.get(courseId)?.name : undefined) ?? null,
      title: raw.title ?? '(제목 없음)',
      posted_at: posted,
      posted_kst: formatKst(posted),
      author: raw.user_name ?? raw.author?.display_name ?? null,
      unread: raw.read_state === 'unread',
      url: client.absolute(raw.html_url),
      ...(bodyChars > 0 ? { body: htmlToText(raw.message, bodyChars) } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    };
  });

  const sinceMs = options.since.getTime();
  return announcements
    .filter((item) => (toDate(item.posted_at)?.getTime() ?? sinceMs) >= sinceMs)
    .sort((a, b) => (toDate(b.posted_at)?.getTime() ?? 0) - (toDate(a.posted_at)?.getTime() ?? 0))
    .slice(0, options.limit ?? 30);
}

// ───────────── 마감·일정 ─────────────

const DEADLINE_KINDS: Record<string, DeadlineKind> = {
  assignment: 'assignment',
  quiz: 'quiz',
  discussion_topic: 'discussion',
};

async function fetchPlanner(client: CanvasClient, from: Date, to: Date): Promise<RawPlannerItem[]> {
  return client.getAll<RawPlannerItem>(
    '/api/v1/planner/items',
    { start_date: from.toISOString(), end_date: to.toISOString(), per_page: 100 },
    600,
  );
}

function splitPlanner(
  client: CanvasClient,
  items: readonly RawPlannerItem[],
  courses: readonly Course[],
): { deadlines: Deadline[]; events: CalendarEvent[] } {
  const byId = new Map(courses.map((course) => [course.id, course]));
  const deadlines: Deadline[] = [];
  const events: CalendarEvent[] = [];
  for (const item of items) {
    // 과목에 속한 항목은 대상 과목 것만 남긴다 (지난 학기 과목 제외).
    if (item.course_id !== undefined && !byId.has(item.course_id)) continue;
    const courseName = (item.course_id !== undefined ? byId.get(item.course_id)?.name : undefined) ?? item.context_name ?? null;
    const plannable = item.plannable ?? {};
    const kind = DEADLINE_KINDS[item.plannable_type];
    if (kind) {
      const due = plannable.due_at ?? plannable.todo_date ?? item.plannable_date ?? null;
      const flags = item.submissions && typeof item.submissions === 'object' ? item.submissions : {};
      deadlines.push({
        kind,
        id: item.plannable_id,
        course_id: item.course_id ?? null,
        course: courseName,
        title: plannable.title ?? '(제목 없음)',
        due_at: due,
        due_kst: formatKst(due),
        submitted: Boolean(flags.submitted || flags.excused),
        graded: Boolean(flags.graded),
        missing: Boolean(flags.missing),
        late: Boolean(flags.late),
        points: plannable.points_possible ?? null,
        created_at: plannable.created_at ?? null,
        url: client.absolute(item.html_url),
      });
    } else if (item.plannable_type === 'calendar_event') {
      const start = plannable.start_at ?? item.plannable_date ?? null;
      events.push({
        id: item.plannable_id,
        course_id: item.course_id ?? null,
        course: courseName,
        title: plannable.title ?? '(제목 없음)',
        start_at: start,
        start_kst: formatKst(start),
        end_at: plannable.end_at ?? null,
        location: plannable.location_name || null,
        url: client.absolute(item.html_url),
      });
    }
  }
  return { deadlines, events };
}

const dueMs = (item: { due_at: string | null }): number => toDate(item.due_at)?.getTime() ?? Infinity;

export async function getDeadlines(
  client: CanvasClient,
  courses: readonly Course[],
  options: { daysAhead: number; overdueDays?: number; includeSubmitted?: boolean; now?: Date },
): Promise<{ upcoming: Deadline[]; overdue: Deadline[]; events: CalendarEvent[] }> {
  const now = options.now ?? new Date();
  const overdueDays = options.overdueDays ?? 7;
  const planner = await fetchPlanner(
    client,
    new Date(now.getTime() - overdueDays * DAY_MS),
    new Date(now.getTime() + options.daysAhead * DAY_MS),
  );
  const { deadlines, events } = splitPlanner(client, planner, courses);
  const nowMs = now.getTime();
  const upcoming = deadlines
    .filter((item) => dueMs(item) >= nowMs && (options.includeSubmitted || !item.submitted))
    .sort((a, b) => dueMs(a) - dueMs(b));
  const overdue = deadlines
    .filter((item) => dueMs(item) < nowMs && !item.submitted && !item.graded)
    .sort((a, b) => dueMs(b) - dueMs(a));
  const upcomingEvents = events
    .filter((event) => (toDate(event.start_at)?.getTime() ?? 0) >= nowMs)
    .sort((a, b) => (toDate(a.start_at)?.getTime() ?? 0) - (toDate(b.start_at)?.getTime() ?? 0));
  return { upcoming, overdue, events: upcomingEvents };
}

// ───────────── 강의자료 ─────────────

const ITEM_KINDS: Record<string, MaterialKind> = {
  File: 'file',
  Page: 'page',
  ExternalUrl: 'link',
  // 서울대 eTL의 강의 영상·주차 학습(LearningX)은 외부 도구 항목으로 들어온다.
  ExternalTool: 'lecture',
  Assignment: 'assignment',
  Quiz: 'quiz',
  Discussion: 'discussion',
};

interface FlatItem {
  raw: RawModuleItem;
  module: string;
  kind: MaterialKind;
}

async function fetchModules(client: CanvasClient, courseId: number): Promise<RawModule[]> {
  const modules = await client.getAll<RawModule>(
    `/api/v1/courses/${courseId}/modules`,
    { include: ['items'], per_page: 50 },
    300,
  );
  // 항목이 많은 모듈은 목록에서 items가 빠지므로 따로 읽는다.
  await mapLimit(
    modules.filter((module) => !Array.isArray(module.items)),
    3,
    async (module) => {
      module.items = await client.getAll<RawModuleItem>(
        module.items_url ?? `/api/v1/courses/${courseId}/modules/${module.id}/items`,
        undefined,
        500,
      );
    },
  );
  return modules;
}

function flattenItems(modules: readonly RawModule[]): FlatItem[] {
  const items: FlatItem[] = [];
  for (const module of modules) {
    for (const raw of module.items ?? []) {
      if (raw.type === 'SubHeader') continue;
      items.push({ raw, module: module.name ?? '', kind: ITEM_KINDS[raw.type] ?? 'other' });
    }
  }
  return items;
}

function itemUrl(client: CanvasClient, item: RawModuleItem): string | null {
  return item.type === 'ExternalUrl' && item.external_url ? item.external_url : client.absolute(item.html_url);
}

function fileInfo(file: RawFile): FileInfo {
  return {
    size: file.size ?? null,
    content_type: file['content-type'] ?? null,
    created_at: file.created_at ?? null,
    updated_at: file.updated_at ?? file.modified_at ?? null,
  };
}

function fileUrl(client: CanvasClient, courseId: number, fileId: number): string {
  return `${client.baseUrl}/courses/${courseId}/files/${fileId}`;
}

/**
 * 파일 탭 목록(최근 수정순). 과목에서 파일 탭을 막아 둔 경우 null.
 * sinceMs를 주면 그 시각보다 오래된 파일이 나오는 페이지에서 읽기를 멈춘다.
 */
async function fetchCourseFiles(client: CanvasClient, courseId: number, sinceMs?: number): Promise<RawFile[] | null> {
  const stop =
    sinceMs === undefined
      ? undefined
      : (page: RawFile[]): boolean => {
          const last = page[page.length - 1];
          const updated = toDate(last?.updated_at ?? last?.modified_at)?.getTime();
          return updated !== undefined && updated < sinceMs;
        };
  return softFail(() =>
    client.getAll<RawFile>(`/api/v1/courses/${courseId}/files`, { sort: 'updated_at', order: 'desc', per_page: 100 }, 300, stop),
  );
}

/** 파일의 생성·수정 시각이 기준 시각 이후면 그 근거와 시각을 돌려준다. */
function fileChange(file: RawFile, sinceMs: number): { reason: 'created' | 'updated'; at: Date } | null {
  const created = toDate(file.created_at);
  if (created && created.getTime() >= sinceMs) return { reason: 'created', at: created };
  const updated = toDate(file.updated_at ?? file.modified_at);
  if (updated && updated.getTime() >= sinceMs) return { reason: 'updated', at: updated };
  return null;
}

async function newMaterialsForCourse(
  client: CanvasClient,
  course: Course,
  sinceMs: number,
  index: SeenIndex | null,
  nowMs: number,
): Promise<{ materials: Material[]; undated: number }> {
  const [modules, files] = await Promise.all([
    softFail(() => fetchModules(client, course.id)),
    fetchCourseFiles(client, course.id, sinceMs),
  ]);
  const items = flattenItems(modules ?? []);
  const fileById = new Map((files ?? []).map((file) => [file.id, file]));
  const materials: Material[] = [];
  const base = { course_id: course.id, course: course.name };
  const material = (
    title: string,
    kind: MaterialKind,
    module: string | null,
    url: string | null,
    reason: Material['reason'],
    at: Date,
    file?: RawFile,
  ): Material => ({
    ...base,
    module,
    title,
    kind,
    url,
    reason,
    appeared_at: at.toISOString(),
    appeared_kst: formatKst(at.toISOString()),
    ...(file ? { file: fileInfo(file) } : {}),
  });

  // 파일 탭이 막힌 과목은 모듈에 걸린 파일을 하나씩 읽어야 시각을 알 수 있다.
  // 파일 id는 만들어진 순서대로 커지므로 id가 큰 것부터 보다가, 기준 시각보다 오래된 파일이 나오면 멈춘다.
  if (files === null) {
    const candidates = items
      .filter((item) => item.kind === 'file' && item.raw.content_id !== undefined)
      .sort((a, b) => (b.raw.content_id ?? 0) - (a.raw.content_id ?? 0))
      .slice(0, MAX_FILE_LOOKUPS_PER_COURSE);
    for (const batch of chunk(candidates, FILE_LOOKUP_BATCH)) {
      const looked = await Promise.all(
        batch.map((item) =>
          softFail(() => client.get<RawFile>(`/api/v1/courses/${course.id}/files/${item.raw.content_id}`)),
        ),
      );
      let reachedOld = false;
      let readable = 0;
      for (const file of looked) {
        if (!file) continue;
        readable += 1;
        fileById.set(file.id, file);
        const created = toDate(file.created_at)?.getTime();
        if (created === undefined || created < sinceMs) reachedOld = true;
      }
      if (reachedOld || readable === 0) break;
    }
  }

  index?.observe(
    course.id,
    items.map((item) => item.raw.id),
    nowMs,
  );

  let undated = 0;
  const reportedPages = new Set<string>();
  for (const item of items) {
    const title = item.raw.title ?? '(제목 없음)';
    const url = itemUrl(client, item.raw);
    const seenMs = index?.firstSeen(course.id, item.raw.id) ?? 0;
    const known = item.kind === 'file' && item.raw.content_id !== undefined ? fileById.get(item.raw.content_id) : undefined;

    // 직전 확인 시각을 since로 넘기는 흐름에서 같은 항목이 두 번 나오지 않도록 "이후"만 본다.
    if (seenMs > sinceMs) {
      materials.push(material(title, item.kind, item.module, url, 'first_seen', new Date(seenMs), known));
      if (item.kind === 'page' && item.raw.page_url) reportedPages.add(item.raw.page_url);
    } else if (known) {
      const change = fileChange(known, sinceMs);
      if (change) materials.push(material(title, 'file', item.module, url, change.reason, change.at, known));
    } else if (!index && (item.kind === 'link' || item.kind === 'lecture')) {
      undated += 1;
    }
  }

  // 모듈에 걸리지 않고 파일 탭에만 올라온 파일.
  const inModules = new Set(items.map((item) => item.raw.content_id).filter((id) => id !== undefined));
  for (const file of files ?? []) {
    if (inModules.has(file.id)) continue;
    const change = fileChange(file, sinceMs);
    if (change) {
      materials.push(
        material(file.display_name ?? file.filename ?? '(이름 없는 파일)', 'file', null, fileUrl(client, course.id, file.id), change.reason, change.at, file),
      );
    }
  }

  // 페이지는 만든·고친 시각으로 본다 (색인이 이미 잡은 것은 제외).
  const pageItems = items.filter((item) => item.kind === 'page');
  if (pageItems.length > 0) {
    const moduleBySlug = new Map(pageItems.map((item) => [item.raw.page_url, item.module]));
    let pages = await softFail(() =>
      client.getAll<RawPage>(`/api/v1/courses/${course.id}/pages`, { sort: 'updated_at', order: 'desc', per_page: 30 }, 30),
    );
    if (pages === null) {
      // 페이지 목록이 막힌 과목: 가장 최근에 추가된 항목 몇 개만 직접 읽는다 (항목 id는 추가된 순서대로 커진다).
      const recent = pageItems
        .filter((item) => item.raw.url || item.raw.page_url)
        .sort((a, b) => b.raw.id - a.raw.id)
        .slice(0, PAGE_LOOKUPS_PER_COURSE);
      const looked = await Promise.all(
        recent.map((item) =>
          softFail(() =>
            client.get<RawPage>(item.raw.url ?? `/api/v1/courses/${course.id}/pages/${encodeURIComponent(item.raw.page_url ?? '')}`),
          ),
        ),
      );
      pages = looked.filter((page): page is RawPage => page !== null);
    }
    for (const page of pages) {
      if (page.url !== undefined && reportedPages.has(page.url)) continue;
      const created = toDate(page.created_at);
      const updated = toDate(page.updated_at);
      const title = page.title ?? '(제목 없음)';
      const module = moduleBySlug.get(page.url) ?? null;
      if (created && created.getTime() >= sinceMs) {
        materials.push(material(title, 'page', module, client.absolute(page.html_url), 'created', created));
      } else if (updated && updated.getTime() >= sinceMs) {
        materials.push(material(title, 'page', module, client.absolute(page.html_url), 'updated', updated));
      }
    }
  }

  return { materials, undated };
}

/** 기준 시각 이후 새로 올라오거나 바뀐 강의자료. */
export async function getNewMaterials(
  client: CanvasClient,
  courses: readonly Course[],
  options: { since: Date; index?: SeenIndex | null; now?: Date },
): Promise<NewMaterials> {
  const index = options.index ?? null;
  const nowMs = (options.now ?? new Date()).getTime();
  const sinceMs = options.since.getTime();
  const perCourse = await mapLimit(courses, 3, (course) => newMaterialsForCourse(client, course, sinceMs, index, nowMs));

  const notes: string[] = [];
  const undated = perCourse.reduce((sum, entry) => sum + entry.undated, 0);
  if (!index && undated > 0) {
    notes.push(
      `링크·강의 영상 항목 ${undated}개는 eTL이 올린 시각을 알려 주지 않아 새 자료 판정에서 빠졌습니다. 저장소(Upstash)를 연결하면 이 항목들도 추적됩니다.`,
    );
  }
  const materials = perCourse
    .flatMap((entry) => entry.materials)
    .sort((a, b) => b.appeared_at.localeCompare(a.appeared_at));
  return { materials, tracking: index ? 'first_seen_index' : 'timestamps_only', notes };
}

/** 한 과목의 모듈 구조와 자료 목록. */
export async function getCourseMaterials(client: CanvasClient, course: Course): Promise<CourseMaterials> {
  const [modules, files] = await Promise.all([
    softFail(() => fetchModules(client, course.id)),
    fetchCourseFiles(client, course.id),
  ]);
  const fileById = new Map((files ?? []).map((file) => [file.id, file]));
  const inModules = new Set<number>();
  const outModules = (modules ?? []).map((module) => ({
    name: module.name ?? '',
    items: (module.items ?? [])
      .filter((item) => item.type !== 'SubHeader')
      .map((item) => {
        const kind = ITEM_KINDS[item.type] ?? 'other';
        const file = kind === 'file' && item.content_id !== undefined ? fileById.get(item.content_id) : undefined;
        if (item.content_id !== undefined && kind === 'file') inModules.add(item.content_id);
        return {
          title: item.title ?? '(제목 없음)',
          kind,
          url: itemUrl(client, item),
          ...(file ? { file: fileInfo(file) } : {}),
        };
      }),
  }));
  return {
    course: { id: course.id, name: course.name },
    files_tab_accessible: files !== null,
    modules: outModules,
    other_files: (files ?? [])
      .filter((file) => !inModules.has(file.id))
      .map((file) => ({
        title: file.display_name ?? file.filename ?? '(이름 없는 파일)',
        url: fileUrl(client, course.id, file.id),
        file: fileInfo(file),
      })),
  };
}

// ───────────── 과제 상세 ─────────────

export async function getAssignment(client: CanvasClient, courseId: number, assignmentId: number): Promise<AssignmentDetail> {
  const raw = await client.get<RawAssignment>(`/api/v1/courses/${courseId}/assignments/${assignmentId}`, {
    include: ['submission'],
  });
  const submission = raw.submission ?? null;
  const state = submission?.workflow_state ?? '';
  return {
    id: raw.id,
    course_id: courseId,
    title: raw.name ?? '(제목 없음)',
    description: htmlToText(raw.description, 4000),
    due_at: raw.due_at ?? null,
    due_kst: formatKst(raw.due_at),
    available_from: raw.unlock_at ?? null,
    locks_at: raw.lock_at ?? null,
    points: raw.points_possible ?? null,
    submission_types: raw.submission_types ?? [],
    submitted: Boolean(submission?.submitted_at) || ['submitted', 'graded', 'pending_review'].includes(state),
    submitted_at: submission?.submitted_at ?? null,
    grade: submission?.grade ?? null,
    score: submission?.score ?? null,
    late: Boolean(submission?.late),
    missing: Boolean(submission?.missing),
    url: client.absolute(raw.html_url),
  };
}

// ───────────── 한 번에 보기 ─────────────

export interface WhatsNewOptions {
  since: Date;
  /** 다가오는 마감을 며칠 앞까지 볼지. */
  daysAhead?: number;
  now?: Date;
  store?: StateStore | null;
  stateKey?: string;
}

/** 기준 시각 이후의 새 공지·새 자료·새 과제와, 다가오는 마감·미제출 과제를 한 번에 모은다. */
export async function whatsNew(client: CanvasClient, options: WhatsNewOptions): Promise<WhatsNew> {
  const now = options.now ?? new Date();
  const daysAhead = options.daysAhead ?? 7;
  const nowMs = now.getTime();
  const sinceMs = options.since.getTime();
  const notes: string[] = [];

  const courses = await listCourses(client, { now });

  let index: SeenIndex | null = null;
  if (options.store && options.stateKey) {
    try {
      index = await SeenIndex.load(options.store, options.stateKey);
    } catch (error) {
      notes.push(`저장소를 읽지 못해 시각 기준으로만 새 자료를 판정했습니다: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const [announcements, planner, materials] = await Promise.all([
    getAnnouncements(client, courses, { since: options.since, until: now }),
    fetchPlanner(client, new Date(nowMs - 7 * DAY_MS), new Date(nowMs + 90 * DAY_MS)),
    getNewMaterials(client, courses, { since: options.since, index, now }),
  ]);

  if (index) {
    try {
      await index.save();
    } catch (error) {
      notes.push(`저장소에 기록하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const { deadlines, events } = splitPlanner(client, planner, courses);
  const horizon = nowMs + daysAhead * DAY_MS;
  const upcoming = deadlines
    .filter((item) => dueMs(item) >= nowMs && dueMs(item) <= horizon && !item.submitted)
    .sort((a, b) => dueMs(a) - dueMs(b));
  const overdue = deadlines
    .filter((item) => dueMs(item) < nowMs && !item.submitted && !item.graded)
    .sort((a, b) => dueMs(b) - dueMs(a));
  const newAssignments = deadlines
    .filter((item) => (toDate(item.created_at)?.getTime() ?? 0) >= sinceMs && dueMs(item) >= nowMs)
    .sort((a, b) => (toDate(b.created_at)?.getTime() ?? 0) - (toDate(a.created_at)?.getTime() ?? 0));
  const upcomingEvents = events
    .filter((event) => {
      const start = toDate(event.start_at)?.getTime() ?? 0;
      return start >= nowMs && start <= horizon;
    })
    .sort((a, b) => (toDate(a.start_at)?.getTime() ?? 0) - (toDate(b.start_at)?.getTime() ?? 0));

  notes.push(...materials.notes);
  notes.push('마감일이 지정되지 않은 과제는 eTL 일정에 나오지 않아 여기에도 빠집니다.');

  const checkedAt = now.toISOString();
  const sinceIso = options.since.toISOString();
  return {
    checked_at: checkedAt,
    checked_kst: formatKst(checkedAt),
    since: sinceIso,
    since_kst: formatKst(sinceIso),
    summary: [
      `새 공지 ${announcements.length}건`,
      `새 자료 ${materials.materials.length}건`,
      `새 과제 ${newAssignments.length}건`,
      `${daysAhead}일 내 마감 ${upcoming.length}건`,
      `기한 지난 미제출 ${overdue.length}건`,
    ].join(', '),
    courses: courses.map((course) => ({ id: course.id, name: course.name })),
    new_announcements: announcements,
    new_materials: materials.materials,
    new_assignments: newAssignments,
    upcoming_deadlines: upcoming,
    overdue,
    upcoming_events: upcomingEvents,
    tracking: materials.tracking,
    notes,
  };
}
