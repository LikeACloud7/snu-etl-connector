import type { Announcement, Deadline, Material, WhatsNew } from './etl.js';

export interface Digest {
  subject: string;
  text: string;
  html: string;
  /** 알릴 내용이 하나도 없는지. */
  empty: boolean;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

interface Section {
  title: string;
  lines: Array<{ text: string; url: string | null }>;
}

function deadlineLine(item: Deadline): { text: string; url: string | null } {
  return { text: `[${item.course ?? '과목 미상'}] ${item.title} · ${item.due_kst ?? '마감일 없음'}`, url: item.url };
}

function announcementLine(item: Announcement): { text: string; url: string | null } {
  return { text: `[${item.course ?? '과목 미상'}] ${item.title} · ${item.posted_kst ?? ''}`.trim(), url: item.url };
}

function materialLine(item: Material): { text: string; url: string | null } {
  const where = item.module ? ` (${item.module})` : '';
  return { text: `[${item.course}] ${item.title}${where}`, url: item.url };
}

/** whats_new 결과를 요약 메일(제목·텍스트·HTML)로 만든다. */
export function buildDigest(news: WhatsNew): Digest {
  const sections: Section[] = [
    { title: '기한 지난 미제출', lines: news.overdue.map(deadlineLine) },
    { title: '다가오는 마감', lines: news.upcoming_deadlines.map(deadlineLine) },
    { title: '새 공지', lines: news.new_announcements.map(announcementLine) },
    { title: '새 강의자료', lines: news.new_materials.map(materialLine) },
    { title: '새 과제', lines: news.new_assignments.map(deadlineLine) },
  ].filter((section) => section.lines.length > 0);

  const empty = sections.length === 0;
  const subject = empty ? '[eTL] 새 소식 없음' : `[eTL] ${news.summary}`;
  const header = `${news.since_kst ?? news.since} 이후 · 확인 시각 ${news.checked_kst ?? news.checked_at}`;

  const text = [
    header,
    '',
    ...(empty
      ? ['새 소식이 없습니다.']
      : sections.flatMap((section) => [
          `■ ${section.title} (${section.lines.length})`,
          ...section.lines.map((line) => `- ${line.text}${line.url ? `\n  ${line.url}` : ''}`),
          '',
        ])),
  ]
    .join('\n')
    .trimEnd();

  const html = [
    `<p style="color:#666">${escapeHtml(header)}</p>`,
    ...(empty
      ? ['<p>새 소식이 없습니다.</p>']
      : sections.map(
          (section) =>
            `<h3>${escapeHtml(section.title)} (${section.lines.length})</h3><ul>${section.lines
              .map((line) =>
                line.url
                  ? `<li><a href="${escapeHtml(line.url)}">${escapeHtml(line.text)}</a></li>`
                  : `<li>${escapeHtml(line.text)}</li>`,
              )
              .join('')}</ul>`,
        )),
  ].join('\n');

  return { subject, text, html, empty };
}

/** Resend로 메일을 보낸다. */
export async function sendDigest(
  digest: Digest,
  settings: { apiKey: string; to: string; from: string },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${settings.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: settings.from,
      to: [settings.to],
      subject: digest.subject,
      text: digest.text,
      html: digest.html,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error(`메일 발송 실패 (HTTP ${response.status}) ${detail}`.trim());
  }
}
