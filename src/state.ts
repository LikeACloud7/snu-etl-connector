import { createHash } from 'node:crypto';

/** 작은 문자열 값을 저장하는 저장소. 새 강의자료의 "처음 본 시각"을 기억하는 데 쓴다. */
export interface StateStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export class MemoryStore implements StateStore {
  private readonly data = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
}

/** Upstash Redis의 REST API를 쓰는 저장소. */
export class UpstashStore implements StateStore {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async command(args: string[]): Promise<unknown> {
    const response = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`저장소 요청 실패 (HTTP ${response.status})`);
    const body = (await response.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error(`저장소 오류: ${body.error}`);
    return body.result;
  }

  async get(key: string): Promise<string | null> {
    const result = await this.command(['GET', key]);
    return typeof result === 'string' ? result : null;
  }

  async set(key: string, value: string): Promise<void> {
    await this.command(['SET', key, value]);
  }
}

/** 토큰마다 다른 저장 키를 만든다. 토큰 자체는 저장소에 남기지 않는다. */
export function stateKeyFor(token: string): string {
  return `snu-etl:seen:v1:${createHash('sha256').update(token).digest('hex').slice(0, 16)}`;
}

interface SeenData {
  v: 1;
  /** 과목 id → (모듈 항목 id → 처음 본 시각(ms). 0은 "추적 시작 전부터 있던 것") */
  courses: Record<string, Record<string, number>>;
}

/**
 * 모듈 항목을 "처음 본 시각"으로 기록하는 색인.
 * eTL은 링크·LearningX 강의 항목에 올린 시각을 주지 않고, 미리 만들어 두고 나중에 공개하는 자료도 많다.
 * 그래서 항목이 처음 보인 때를 직접 기록해 두고 그 시각으로 새 자료를 가려낸다.
 */
export class SeenIndex {
  private dirty = false;

  private constructor(
    private readonly store: StateStore,
    private readonly key: string,
    private readonly data: SeenData,
  ) {}

  static async load(store: StateStore, key: string): Promise<SeenIndex> {
    let data: SeenData = { v: 1, courses: {} };
    const raw = await store.get(key);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<SeenData>;
        if (parsed.v === 1 && parsed.courses && typeof parsed.courses === 'object') {
          data = { v: 1, courses: parsed.courses };
        }
      } catch {
        // 깨진 값은 버리고 새로 시작한다.
      }
    }
    return new SeenIndex(store, key, data);
  }

  /**
   * 과목의 현재 항목 목록을 기록한다. 처음 보는 과목이면 전부 "원래 있던 것"(0)으로,
   * 이미 추적 중인 과목이면 새 항목만 지금 시각으로 적는다. 사라진 항목은 지운다.
   */
  observe(courseId: number, itemIds: readonly number[], nowMs: number): void {
    const courseKey = String(courseId);
    const previous = this.data.courses[courseKey];
    const next: Record<string, number> = {};
    let changed = previous === undefined;
    for (const id of itemIds) {
      const itemKey = String(id);
      const seen = previous?.[itemKey];
      if (seen !== undefined) {
        next[itemKey] = seen;
      } else {
        next[itemKey] = previous === undefined ? 0 : nowMs;
        changed = true;
      }
    }
    if (previous && Object.keys(previous).length !== Object.keys(next).length) changed = true;
    if (changed) {
      this.data.courses[courseKey] = next;
      this.dirty = true;
    }
  }

  /** 항목을 처음 본 시각(ms). 추적 전부터 있던 항목은 0, 모르는 항목은 undefined. */
  firstSeen(courseId: number, itemId: number): number | undefined {
    return this.data.courses[String(courseId)]?.[String(itemId)];
  }

  async save(): Promise<void> {
    if (!this.dirty) return;
    await this.store.set(this.key, JSON.stringify(this.data));
    this.dirty = false;
  }
}
