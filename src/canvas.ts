export type CanvasErrorKind = 'unauthenticated' | 'forbidden' | 'not_found' | 'rate_limited' | 'network' | 'other';

export class CanvasError extends Error {
  constructor(
    message: string,
    readonly kind: CanvasErrorKind,
    readonly status: number,
    readonly path: string,
  ) {
    super(message);
    this.name = 'CanvasError';
  }
}

export type ParamValue = string | number | boolean | undefined | ReadonlyArray<string | number>;
export type Params = Record<string, ParamValue>;

export interface CanvasClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** 한 목록에서 따라갈 최대 페이지 수. */
  maxPages?: number;
}

/** eTL(Canvas) REST API를 읽기만 하는 클라이언트. GET 요청만 보낸다. */
export class CanvasClient {
  readonly baseUrl: string;
  private readonly origin: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxPages: number;

  constructor(options: CanvasClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.origin = new URL(this.baseUrl).origin;
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxPages = options.maxPages ?? 10;
  }

  /** 상대 경로를 eTL 절대 주소로 바꾼다. 이미 절대 주소면 그대로 둔다. */
  absolute(pathOrUrl: string | null | undefined): string | null {
    if (!pathOrUrl) return null;
    try {
      return new URL(pathOrUrl, `${this.baseUrl}/`).toString();
    } catch {
      return null;
    }
  }

  private buildUrl(pathOrUrl: string, params?: Params): string {
    const url = new URL(pathOrUrl, `${this.baseUrl}/`);
    // 토큰이 다른 서버로 새지 않도록 eTL 주소로만 요청한다.
    if (url.origin !== this.origin) {
      throw new CanvasError('eTL이 아닌 주소로는 요청하지 않습니다.', 'other', 0, pathOrUrl);
    }
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const entry of value) url.searchParams.append(`${key}[]`, String(entry));
      } else {
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  private async request(url: string, path: string): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new CanvasError(`eTL에 연결하지 못했습니다: ${reason}`, 'network', 0, path);
    }
    if (response.ok) return response;

    const detail = await readErrorMessage(response);
    const status = response.status;
    if (status === 401 && response.headers.has('www-authenticate')) {
      throw new CanvasError(
        'eTL 토큰이 잘못됐거나 만료됐습니다. eTL 설정에서 새 액세스 토큰을 발급해 ETL_TOKEN을 바꿔 주세요.',
        'unauthenticated',
        status,
        path,
      );
    }
    if (status === 401 || (status === 403 && !/rate limit/i.test(detail))) {
      throw new CanvasError(`이 항목을 볼 권한이 없습니다${detail ? `: ${detail}` : '.'}`, 'forbidden', status, path);
    }
    if (status === 404) {
      throw new CanvasError('eTL에서 해당 항목을 찾지 못했습니다.', 'not_found', status, path);
    }
    if (status === 429 || status === 403) {
      throw new CanvasError('eTL 요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요.', 'rate_limited', status, path);
    }
    throw new CanvasError(`eTL이 오류를 돌려줬습니다 (HTTP ${status})${detail ? `: ${detail}` : ''}`, 'other', status, path);
  }

  /** 단일 항목을 읽는다. */
  async get<T>(path: string, params?: Params): Promise<T> {
    const response = await this.request(this.buildUrl(path, params), path);
    return (await parseJson(response, path)) as T;
  }

  /**
   * 목록을 읽는다. Link 헤더의 다음 페이지를 따라가며, maxItems에서 멈춘다.
   * stop이 한 페이지를 보고 true를 돌려주면 그 페이지까지만 읽는다 (정렬된 목록에서 필요한 만큼만 읽을 때).
   */
  async getAll<T>(path: string, params?: Params, maxItems = 1000, stop?: (page: T[]) => boolean): Promise<T[]> {
    let url: string | null = this.buildUrl(path, { per_page: 100, ...params });
    const items: T[] = [];
    for (let page = 0; url && page < this.maxPages; page++) {
      const response: Response = await this.request(url, path);
      const data = await parseJson(response, path);
      if (!Array.isArray(data)) {
        throw new CanvasError('eTL 응답이 목록 형식이 아닙니다.', 'other', response.status, path);
      }
      items.push(...(data as T[]));
      if (items.length >= maxItems) return items.slice(0, maxItems);
      if (stop?.(data as T[])) return items;
      const next = nextLink(response.headers.get('link'));
      url = next ? this.buildUrl(next) : null;
    }
    return items;
  }
}

async function parseJson(response: Response, path: string): Promise<unknown> {
  const text = (await response.text()).replace(/^while\(1\);/, '');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CanvasError('eTL 응답을 해석하지 못했습니다.', 'other', response.status, path);
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = JSON.parse((await response.text()).replace(/^while\(1\);/, '')) as {
      errors?: Array<{ message?: string }>;
      message?: string;
    };
    return (body.errors?.[0]?.message ?? body.message ?? '').slice(0, 200);
  } catch {
    return '';
  }
}

/** `Link: <url>; rel="next"` 헤더에서 다음 페이지 주소를 꺼낸다. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** 동시에 limit개까지만 실행한다. 결과 순서는 입력 순서와 같다. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index] as T, index);
    }
  });
  await Promise.all(workers);
  return results;
}
