export const DEFAULT_BASE_URL = 'https://myetl.snu.ac.kr';
export const MIN_SECRET_LENGTH = 24;

export interface Config {
  /** eTL 주소 (끝에 슬래시 없음). */
  baseUrl: string;
  /** eTL 개인 액세스 토큰. 없으면 도구 호출이 안내 오류를 돌려준다. */
  token: string | null;
  /** 커넥터 접속용 비밀값. 없거나 너무 짧으면 모든 요청을 거절한다. */
  connectorSecret: string | null;
  /** 주소에 비밀값을 넣는 방식(/mcp/<비밀값>, ?key=)을 허용할지. */
  allowUrlSecret: boolean;
  cronSecret: string | null;
  store: { url: string; token: string } | null;
  digest: { apiKey: string; to: string; from: string } | null;
  digestSendEmpty: boolean;
}

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function flag(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(value?.trim() ?? '');
}

export function loadConfig(env: Env = process.env): Config {
  const baseUrl = (clean(env.ETL_BASE_URL) ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl);
  if (!baseUrl.startsWith('https://') && !isLocal) {
    throw new Error('ETL_BASE_URL은 https:// 로 시작해야 합니다.');
  }

  const secret = clean(env.CONNECTOR_SECRET);
  const storeUrl = clean(env.UPSTASH_REDIS_REST_URL) ?? clean(env.KV_REST_API_URL);
  const storeToken = clean(env.UPSTASH_REDIS_REST_TOKEN) ?? clean(env.KV_REST_API_TOKEN);
  const resendKey = clean(env.RESEND_API_KEY);
  const digestTo = clean(env.DIGEST_TO);

  return {
    baseUrl,
    token: clean(env.ETL_TOKEN),
    connectorSecret: secret && secret.length >= MIN_SECRET_LENGTH ? secret : null,
    allowUrlSecret: flag(env.ALLOW_URL_SECRET),
    cronSecret: clean(env.CRON_SECRET),
    store: storeUrl && storeToken ? { url: storeUrl.replace(/\/+$/, ''), token: storeToken } : null,
    digest:
      resendKey && digestTo
        ? { apiKey: resendKey, to: digestTo, from: clean(env.DIGEST_FROM) ?? 'eTL 알림 <onboarding@resend.dev>' }
        : null,
    digestSendEmpty: flag(env.DIGEST_SEND_EMPTY),
  };
}
