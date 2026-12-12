import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { CanvasClient, CanvasError } from './canvas.js';
import {
  getAnnouncements,
  getAssignment,
  getCourseMaterials,
  getDeadlines,
  listCourses,
  whatsNew,
  type Course,
} from './etl.js';
import type { StateStore } from './state.js';
import { formatKst, toDate } from './text.js';

export const SERVER_NAME = 'snu-etl';
export const SERVER_VERSION = '0.1.0';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface ServerDeps {
  /** eTL 토큰이 없으면 null. 이때 도구는 설정 안내를 돌려준다. */
  client: CanvasClient | null;
  store?: StateStore | null;
  stateKey?: string;
  now?: () => Date;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function ok(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

const INSTRUCTIONS = [
  '서울대학교 eTL(myetl.snu.ac.kr)의 수강 과목, 공지, 과제 마감, 강의자료를 읽기 전용으로 조회합니다.',
  '주기적으로 새 소식을 확인할 때는 whats_new 하나만 부르면 됩니다. since에는 마지막으로 확인한 시각을 넣으세요.',
  '시각은 UTC(ISO 8601)와 한국 시간(*_kst)을 함께 돌려줍니다. 사용자에게는 한국 시간으로 알려 주세요.',
  '과제 제출이나 글쓰기 같은 쓰기 동작은 지원하지 않습니다.',
].join(' ');

export function buildServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  const now = (): Date => deps.now?.() ?? new Date();

  /** eTL 호출을 감싸서 오류를 사람이 읽을 수 있는 도구 오류로 바꾼다. */
  async function run(work: (client: CanvasClient) => Promise<unknown>): Promise<ToolResult> {
    if (!deps.client) {
      return fail('eTL 토큰이 설정되지 않았습니다. 서버 환경변수 ETL_TOKEN에 eTL 개인 액세스 토큰을 넣어 주세요.');
    }
    try {
      return ok(await work(deps.client));
    } catch (error) {
      if (error instanceof CanvasError) return fail(error.message);
      return fail(`처리 중 오류가 났습니다: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function findCourse(client: CanvasClient, courseId: number): Promise<Course> {
    const courses = await listCourses(client, { includePast: true, now: now() });
    const course = courses.find((entry) => entry.id === courseId);
    if (!course) {
      throw new CanvasError(`수강 중인 과목에서 id ${courseId}를 찾지 못했습니다. list_courses로 과목 id를 확인해 주세요.`, 'not_found', 404, 'courses');
    }
    return course;
  }

  server.registerTool(
    'list_courses',
    {
      title: '수강 과목 목록',
      description:
        '서울대 eTL에서 수강 중인 과목 목록(id, 이름, 학기)을 돌려줍니다. 다른 도구에 넣을 course_id를 찾을 때 씁니다. 기본은 이번 학기 과목만.',
      inputSchema: z.object({
        include_past_terms: z.boolean().optional().describe('지난 학기 과목도 포함할지. 기본 false.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ include_past_terms }) =>
      run(async (client) => ({
        courses: await listCourses(client, { includePast: include_past_terms ?? false, now: now() }),
      })),
  );

  server.registerTool(
    'get_announcements',
    {
      title: '과목 공지',
      description:
        '최근 올라온 eTL 과목 공지를 최신순으로 돌려줍니다(제목, 과목, 올린 시각, 작성자, 본문 텍스트, 링크). course_id를 주면 그 과목만 봅니다.',
      inputSchema: z.object({
        days: z.number().int().min(1).max(180).optional().describe('며칠 전 공지까지 볼지. 기본 7.'),
        course_id: z.number().int().positive().optional().describe('특정 과목만 볼 때의 과목 id.'),
        limit: z.number().int().min(1).max(50).optional().describe('최대 개수. 기본 20.'),
        include_body: z.boolean().optional().describe('본문을 포함할지. 기본 true.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ days, course_id, limit, include_body }) =>
      run(async (client) => {
        const at = now();
        const courses = course_id ? [await findCourse(client, course_id)] : await listCourses(client, { now: at });
        const announcements = await getAnnouncements(client, courses, {
          since: new Date(at.getTime() - (days ?? 7) * DAY_MS),
          until: at,
          limit: limit ?? 20,
          bodyChars: include_body === false ? 0 : 1200,
        });
        return { count: announcements.length, announcements };
      }),
  );

  server.registerTool(
    'get_deadlines',
    {
      title: '과제·퀴즈 마감',
      description:
        '다가오는 과제·퀴즈·토론 마감(제출 여부 포함), 최근 7일 안에 기한이 지난 미제출 과제, 다가오는 과목 일정을 돌려줍니다. 마감이 빠른 순.',
      inputSchema: z.object({
        days_ahead: z.number().int().min(1).max(120).optional().describe('며칠 앞까지 볼지. 기본 14.'),
        include_submitted: z.boolean().optional().describe('이미 제출한 것도 포함할지. 기본 false.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ days_ahead, include_submitted }) =>
      run(async (client) => {
        const at = now();
        const courses = await listCourses(client, { now: at });
        return getDeadlines(client, courses, {
          daysAhead: days_ahead ?? 14,
          includeSubmitted: include_submitted ?? false,
          now: at,
        });
      }),
  );

  server.registerTool(
    'get_course_materials',
    {
      title: '과목 강의자료 목록',
      description:
        '한 과목의 주차(모듈)별 강의자료 목록을 돌려줍니다: 파일, 페이지, 링크, 강의 영상 항목과 각 링크. 파일 내용 자체는 읽지 않습니다.',
      inputSchema: z.object({
        course_id: z.number().int().positive().describe('과목 id (list_courses로 확인).'),
      }),
      annotations: READ_ONLY,
    },
    async ({ course_id }) => run(async (client) => getCourseMaterials(client, await findCourse(client, course_id))),
  );

  server.registerTool(
    'get_assignment',
    {
      title: '과제 상세',
      description: '과제 하나의 설명, 마감, 배점, 제출 방식, 내 제출 상태와 점수를 돌려줍니다.',
      inputSchema: z.object({
        course_id: z.number().int().positive().describe('과목 id.'),
        assignment_id: z.number().int().positive().describe('과제 id (get_deadlines의 id).'),
      }),
      annotations: READ_ONLY,
    },
    async ({ course_id, assignment_id }) => run(async (client) => getAssignment(client, course_id, assignment_id)),
  );

  server.registerTool(
    'whats_new',
    {
      title: 'eTL 새 소식 한 번에 보기',
      description:
        '기준 시각 이후의 새 공지, 새로 올라온 강의자료, 새 과제와 함께 다가오는 마감, 기한 지난 미제출 과제를 한 번에 돌려줍니다. 주기적인 확인이나 아침 브리핑에 쓰세요. since(ISO 8601) 또는 hours 중 하나로 기준을 정하고, 둘 다 없으면 지난 24시간입니다.',
      inputSchema: z.object({
        since: z.string().optional().describe('이 시각 이후의 새 소식만. ISO 8601 (예: 2026-12-12T00:00:00+09:00).'),
        hours: z.number().min(1).max(24 * 60).optional().describe('지난 몇 시간을 볼지. since가 없을 때만 쓰임. 기본 24.'),
        days_ahead: z.number().int().min(1).max(60).optional().describe('다가오는 마감을 며칠 앞까지 볼지. 기본 7.'),
      }),
      annotations: READ_ONLY,
    },
    async ({ since, hours, days_ahead }) =>
      run(async (client) => {
        const at = now();
        let sinceDate: Date;
        if (since) {
          const parsed = toDate(since);
          if (!parsed) throw new Error(`since 값을 시각으로 읽지 못했습니다: ${since}`);
          sinceDate = parsed;
        } else {
          sinceDate = new Date(at.getTime() - (hours ?? 24) * HOUR_MS);
        }
        if (sinceDate.getTime() > at.getTime()) {
          throw new Error(`since가 현재 시각(${formatKst(at.toISOString())})보다 뒤입니다.`);
        }
        return whatsNew(client, {
          since: sinceDate,
          daysAhead: days_ahead ?? 7,
          now: at,
          store: deps.store ?? null,
          ...(deps.stateKey ? { stateKey: deps.stateKey } : {}),
        });
      }),
  );

  return server;
}
