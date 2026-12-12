import { createHash, timingSafeEqual } from 'node:crypto';

/** 요청이 내민 비밀값을 꺼낸다. 헤더가 우선이고, 주소 방식은 허용됐을 때만 본다. */
export function presentedSecret(request: Request, allowUrlSecret: boolean): string | null {
  const auth = request.headers.get('authorization');
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  const header = request.headers.get('x-connector-key')?.trim();
  if (header) return header;

  if (!allowUrlSecret) return null;
  const url = new URL(request.url);
  const key = url.searchParams.get('key')?.trim();
  if (key) return key;
  const match = /\/mcp\/([^/]+)\/?$/.exec(url.pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** 길이와 내용이 드러나지 않도록 해시끼리 상수 시간으로 비교한다. */
export function secretsMatch(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function isAuthorized(request: Request, expected: string | null, allowUrlSecret: boolean): boolean {
  if (!expected) return false;
  const presented = presentedSecret(request, allowUrlSecret);
  return presented !== null && secretsMatch(presented, expected);
}
