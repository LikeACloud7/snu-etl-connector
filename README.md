# snu-etl-connector

서울대학교 eTL(`myetl.snu.ac.kr`)의 **공지 · 과제 마감 · 새 강의자료**를 Claude 같은 AI 비서가 읽을 수 있게 해 주는 **읽기 전용 커넥터**(원격 MCP 서버)입니다.

> A read-only remote MCP server that lets AI assistants such as Claude read announcements, assignment deadlines and newly posted course materials from Seoul National University's eTL (Canvas LMS). Unofficial. Each person deploys their own instance with their own access token. The documentation below is in Korean.

연결해 두면 비서에게 이렇게 물어볼 수 있습니다.

- "eTL에 새로 올라온 거 있어?"
- "이번 주에 마감인 과제 뭐 있어?"
- "자료구조 이번 주 강의자료 목록 보여줘"
- "운영체제 과제 3 설명 요약해줘"

## 어떻게 동작하나요

```mermaid
flowchart LR
  A["AI 비서<br/>(Claude 등)"] -- "접속 비밀값으로 호출" --> B["내 커넥터<br/>(내 Vercel 계정)"]
  B -- "내 eTL 토큰으로 읽기만" --> C["서울대 eTL"]
```

- **각자 하나씩 올려서 자기만 씁니다.** 커넥터 하나에는 한 사람의 eTL 토큰만 들어갑니다. 여러 사람의 토큰을 모아 주는 서비스가 아닙니다.
- **읽기 전용입니다.** eTL에는 조회(GET) 요청만 보냅니다. 과제 제출, 글쓰기, 설정 변경 기능은 없습니다.
- **비공식 도구입니다.** 서울대학교, Instructure(Canvas), Anthropic과 관계가 없습니다.

## 할 수 있는 것

| 도구 | 하는 일 |
| --- | --- |
| `whats_new` | 기준 시각 이후의 새 공지·새 강의자료·새 과제, 다가오는 마감, 기한 지난 미제출을 한 번에 |
| `get_announcements` | 최근 공지 (본문 포함) |
| `get_deadlines` | 다가오는 과제·퀴즈·토론 마감과 제출 여부, 과목 일정 |
| `get_course_materials` | 한 과목의 주차별 자료 목록 (파일·페이지·링크·강의 영상 항목) |
| `get_assignment` | 과제 하나의 설명·배점·제출 상태 |
| `list_courses` | 수강 과목 목록 (기본은 이번 학기) |

## 설치

10분 정도 걸립니다. 서울대 eTL 계정, GitHub 계정, Vercel 계정(무료 Hobby 요금제로 충분)이 필요합니다.

### 1. eTL 액세스 토큰 발급

1. eTL에 로그인한 뒤 [계정 → 설정](https://myetl.snu.ac.kr/profile/settings)으로 갑니다.
2. **승인된 통합** 아래의 **+ 새 액세스 토큰**을 누릅니다.
3. 목적에 `snu-etl-connector` 정도를 적고 **만료일을 지정**합니다(예: 학기 말). 비워 두면 만료되지 않습니다.
4. 생성된 토큰을 복사해 둡니다. 이 창을 닫으면 다시 볼 수 없습니다.

> 토큰은 비밀번호와 같습니다. 채팅, 메신저, 깃 저장소에 붙여 넣지 마세요. 유출이 의심되면 같은 화면에서 바로 삭제할 수 있습니다.

### 2. 접속 비밀값 만들기

커넥터 주소를 알게 된 다른 사람이 내 eTL을 읽지 못하게 막는 비밀번호입니다. **24자 이상**의 무작위 문자열이면 됩니다. macOS·Linux 터미널에서는 아래 명령으로 만들 수 있고, 비밀번호 관리자의 생성 기능을 써도 됩니다.

```bash
openssl rand -hex 32
```

이 값은 3단계(서버)와 4단계(비서 앱)에 **같은 값**을 한 번씩 넣습니다. 끝날 때까지 메모해 두세요.

### 3. Vercel에 배포

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FLikeACloud7%2Fsnu-etl-connector&env=ETL_TOKEN,CONNECTOR_SECRET&envDescription=ETL_TOKEN%3A%20eTL%20%EC%95%A1%EC%84%B8%EC%8A%A4%20%ED%86%A0%ED%81%B0%20%2F%20CONNECTOR_SECRET%3A%2024%EC%9E%90%20%EC%9D%B4%EC%83%81%EC%9D%98%20%EB%AC%B4%EC%9E%91%EC%9C%84%20%EB%AC%B8%EC%9E%90%EC%97%B4&envLink=https%3A%2F%2Fgithub.com%2FLikeACloud7%2Fsnu-etl-connector%23%EC%84%A4%EC%B9%98&project-name=snu-etl-connector&repository-name=snu-etl-connector)

1. 위 버튼을 누르면 내 GitHub 계정에 이 저장소의 복사본이 만들어집니다. 비공개(Private)로 만들어도 됩니다.
2. 환경변수 입력 칸에 값을 넣고 **Deploy**를 누릅니다.

   | 이름 | 값 |
   | --- | --- |
   | `ETL_TOKEN` | 1단계에서 발급한 토큰 |
   | `CONNECTOR_SECRET` | 2단계에서 만든 비밀값 |

3. 배포가 끝나면 프로젝트 주소(`https://<프로젝트>.vercel.app`)를 확인합니다. **커넥터 주소는 뒤에 `/mcp`를 붙인 것**입니다.
4. 브라우저로 `https://<프로젝트>.vercel.app/mcp`를 열어 봅니다. "인증에 실패했습니다"라는 문구가 나오면 정상입니다(비밀값 없이는 열리지 않는다는 뜻).

### 4. Claude에 등록

1. Claude 설정 → **커넥터** → **커스텀 커넥터 추가**로 갑니다.
2. URL에 `https://<프로젝트>.vercel.app/mcp`를 넣습니다.
3. 인증은 **API 키** 방식(`Authorization: Bearer`)을 고르고 2단계의 비밀값을 넣습니다.
4. 저장한 뒤 대화에서 "eTL 수강 과목 보여줘"라고 물어봅니다. 과목 목록이 나오면 끝입니다.

인증 설정을 잘못 넣었다면 커넥터를 지우고 다시 추가하세요. 요금제에 따라 등록할 수 있는 커스텀 커넥터 수가 제한될 수 있습니다.

Claude에 등록한 커넥터는 Duet에서도 쓰입니다. 다만 Duet이 사용자가 말을 걸지 않았을 때(자동 확인, 아침 브리핑)에도 커스텀 커넥터를 부르는지는 확인하지 못했습니다. [자동 알림](#자동-알림-선택) 절을 참고하세요.

### 다른 비서 앱

원격 MCP 서버를 커스텀 커넥터로 추가할 수 있는 앱이면 같은 주소와 같은 헤더(`Authorization: Bearer <비밀값>`)로 등록하면 됩니다. 앱마다 메뉴 이름과 요금제 조건이 다르고, 이 저장소에서는 Claude 외의 앱을 직접 확인하지 못했습니다.

헤더를 보낼 수 없는 앱이라면 Vercel 환경변수에 `ALLOW_URL_SECRET=1`을 추가하고 주소를 `https://<프로젝트>.vercel.app/mcp/<비밀값>` 형태로 등록할 수 있습니다. 주소는 로그나 화면에 남기 쉬우니 꼭 필요할 때만 쓰세요.

## 새 강의자료를 정확히 잡으려면 (선택, 권장)

eTL은 링크나 강의 영상(LearningX) 항목이 올라온 시각을 알려 주지 않고, 교수자가 미리 올려 두었다가 나중에 공개하는 파일도 많습니다. 그래서 이 커넥터는 **각 항목이 처음 보인 시각을 직접 기록**해서 새 자료를 가려냅니다. 기록할 저장소를 연결해야 이 기능이 켜집니다.

1. Vercel 프로젝트 → **Storage** → **Upstash for Redis**를 추가하고(무료 구간으로 충분) 프로젝트에 연결합니다.
2. 다시 배포합니다. `KV_REST_API_URL`·`KV_REST_API_TOKEN`(또는 `UPSTASH_REDIS_REST_URL`·`UPSTASH_REDIS_REST_TOKEN`)이 환경변수로 들어오면 자동으로 사용합니다.

저장소가 없으면 파일·페이지의 생성/수정 시각으로만 판정하고, 링크·강의 영상 항목은 새 자료로 잡지 못합니다(결과의 `notes`에 그렇게 표시됩니다). 저장되는 것은 과목 id, 항목 id, 처음 본 시각뿐이며 토큰이나 본문은 저장하지 않습니다.

처음 연결한 직후에는 기존 항목을 전부 "원래 있던 것"으로 기록하므로 새 자료가 쏟아지지 않습니다. 그 뒤에 추가되는 항목부터 잡힙니다.

## 자동 알림 (선택)

비서가 스스로 커넥터를 불러 주지 않는 경우를 대비해, 서버가 하루 한 번 요약 메일을 보낼 수 있습니다. 메일을 읽는 비서라면 이 메일을 통해 소식을 알게 됩니다.

1. [Resend](https://resend.com)에서 API 키를 발급합니다.
2. Vercel 환경변수를 추가합니다.

   | 이름 | 값 |
   | --- | --- |
   | `CRON_SECRET` | 임의의 긴 문자열 (`openssl rand -hex 32`) |
   | `RESEND_API_KEY` | Resend API 키 |
   | `DIGEST_TO` | 받을 주소 |
   | `DIGEST_FROM` | (선택) 보내는 주소. 기본값 `eTL 알림 <onboarding@resend.dev>` |

3. 다시 배포하면 매일 07:00(KST) 무렵 `/api/cron/digest`가 실행됩니다. Hobby 요금제에서는 실행 시각이 한 시간 안에서 밀릴 수 있습니다.

도메인을 인증하지 않은 Resend 계정은 기본 발신 주소로 **가입한 본인 주소에만** 보낼 수 있습니다. 새 소식이 없는 날은 메일을 보내지 않습니다(`DIGEST_SEND_EMPTY=1`로 바꿀 수 있음). `CRON_SECRET`만 설정하고 메일 설정을 생략하면 메일 없이 새 자료 기록만 매일 갱신합니다.

커넥터 없이도 되는 대안이 있습니다. eTL **계정 → 알림**에서 공지·과제 알림 메일을 켜거나, eTL **캘린더 → 캘린더 피드** 주소를 Google 캘린더에 구독해 두면 마감이 캘린더에 들어옵니다(Canvas 기본 기능).

### Duet이 알아서 부르는지 확인하는 법

1. 커넥터를 등록하고 Duet에 "매일 아침 eTL `whats_new`를 확인해서 새 공지·자료·마감을 알려줘"라고 일러 둡니다.
2. 다음 날 Vercel 프로젝트 → **Logs**에서 내가 말을 걸지 않은 시간대에 `/mcp` 요청이 있었는지 봅니다.
3. 요청이 없다면 위의 요약 메일 방식을 쓰세요.

## 문제 해결

| 증상 | 원인과 해결 |
| --- | --- |
| `/mcp`가 `503`과 함께 "CONNECTOR_SECRET이 설정되지 않았습니다" | 비밀값이 없거나 24자보다 짧습니다. 또는 환경변수를 넣은 뒤 다시 배포하지 않았습니다. |
| 비서 앱에서 인증 실패(`401`) | 앱에 넣은 값이 `CONNECTOR_SECRET`과 다릅니다. 값을 새로 만들어 양쪽에 다시 넣고 재배포하세요. |
| "eTL 토큰이 잘못됐거나 만료됐습니다" | 토큰을 다시 발급해 `ETL_TOKEN`을 바꾸고 재배포하세요. |
| 비서 앱이 서버에 접속하지 못함 | 미리보기(Preview) 배포 주소는 Vercel 로그인 보호가 걸려 있습니다. **프로덕션 주소**를 쓰세요. |
| 과목이 빠져 있음 | 이번 학기 과목은 추정으로 고릅니다. `list_courses`에 `include_past_terms`를 켜서 전체를 확인하세요. |
| 새 강의자료가 안 잡힘 | [저장소 연결](#새-강의자료를-정확히-잡으려면-선택-권장)이 필요합니다. 연결 직후에는 기존 항목이 새 자료로 나오지 않습니다. |
| 코드를 고친 뒤 모든 주소가 `500` | `src/server.ts`, `src/index.ts`, `src/app.ts` 같은 이름의 파일을 만들면 Vercel이 그 파일을 앱 진입점으로 인식합니다. 다른 이름을 쓰세요. |

환경변수를 추가하거나 바꾼 뒤에는 **다시 배포해야** 적용됩니다(Vercel 프로젝트 → Deployments → 최신 배포의 메뉴 → Redeploy).

## 자주 묻는 질문

**웹사이트도 아닌데 왜 서버에 올려야 하나요?**
Claude 같은 비서 앱의 커넥터는 내 컴퓨터가 아니라 비서 회사의 서버에서 인터넷으로 호출됩니다. 그래서 내 컴퓨터가 꺼져 있어도 닿는 공개 https 주소가 필요합니다. 호출될 때만 잠깐 실행되므로 Vercel 무료 요금제로 충분합니다.

**친구에게 내 커넥터 주소를 알려 줘도 되나요?**
안 됩니다. 주소와 비밀값을 받은 사람은 자기 과목이 아니라 **내 과목**을 보게 됩니다. 친구도 이 문서대로 자기 것을 따로 올려야 합니다.

**토큰을 직접 발급하지 않고 "서울대 로그인" 버튼으로 연결할 수는 없나요?**
그러려면 학교가 eTL에 정식 로그인 연동(OAuth 개발자 키)을 발급해 줘야 합니다. 지금은 개인 액세스 토큰이 유일한 방법입니다.

**이 저장소가 업데이트되면 어떻게 반영하나요?**
Deploy 버튼은 복사본을 만들기 때문에 자동으로 따라오지 않습니다. 복사본 저장소를 내려받은 폴더에서 아래를 차례로 실행하면, Vercel이 새 커밋을 보고 다시 배포합니다.

```bash
git remote add upstream https://github.com/LikeACloud7/snu-etl-connector.git
```

```bash
git pull upstream main
```

```bash
git push
```

## 설정 값 전체

| 이름 | 필수 | 설명 |
| --- | --- | --- |
| `ETL_TOKEN` | ✅ | eTL 개인 액세스 토큰 |
| `CONNECTOR_SECRET` | ✅ | 커넥터 접속 비밀값(24자 이상). 없거나 짧으면 모든 요청을 거절 |
| `ETL_BASE_URL` | | 기본 `https://myetl.snu.ac.kr` |
| `ALLOW_URL_SECRET` | | `1`이면 주소에 넣은 비밀값도 허용 |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | | 새 자료 기록용 Upstash Redis |
| `CRON_SECRET` | | 매일 실행(크론) 인증용 |
| `RESEND_API_KEY`, `DIGEST_TO`, `DIGEST_FROM`, `DIGEST_SEND_EMPTY` | | 요약 메일 |

## 알아 둘 점

**보안**

- eTL 토큰에는 범위 제한이 없어, 유출되면 내 계정으로 할 수 있는 일을 대부분 할 수 있습니다. Vercel 환경변수에만 두고 만료일을 정해 두세요.
- 커넥터 주소와 `CONNECTOR_SECRET`을 아는 사람은 내 eTL 내용을 읽을 수 있습니다. 공유하지 마세요.
- 커넥터가 돌려주는 공지·과제 내용은 연결한 AI 서비스로 전달됩니다.
- 이 서버는 eTL에 조회 요청만 보내고, 토큰은 eTL 주소로만 전송합니다.

**한계**

- 강의 영상·출석(LearningX)은 "항목이 생겼다"까지만 알 수 있고, 시청·출석 여부는 읽지 못합니다.
- 마감일이 없는 과제는 마감 목록에 나오지 않습니다.
- 파일 내용(PDF 본문 등)은 읽지 않습니다. 제목과 링크만 알려 줍니다.
- 이번 학기 과목은 추정으로 고릅니다(종료일 → 가장 최근 학기 → 연간 과목).

**정책**

- 비공식 도구입니다. 학교의 eTL 이용 약관을 직접 확인하고 본인 책임으로 사용하세요.
- 본인 토큰으로 본인만 쓰는 용도입니다. 다른 사람의 토큰을 받아 대신 운영하지 마세요. Canvas API 정책은 여러 사람이 쓰는 앱에 OAuth를 요구합니다.
- 요청량은 적습니다(새 소식 확인 한 번에 과목당 몇 건). 짧은 간격으로 반복 호출하도록 설정하지 마세요.
- 학교가 개인 액세스 토큰 발급을 막으면 동작하지 않습니다.

## 직접 설치하기 (CLI)

Deploy 버튼 대신 저장소를 내려받아 올릴 수도 있습니다. Node.js 22.12 이상과 [Vercel CLI](https://vercel.com/docs/cli)가 필요합니다.

```bash
git clone https://github.com/LikeACloud7/snu-etl-connector.git
```

```bash
cd snu-etl-connector && npm install && cp .env.example .env.local
```

`.env.local`의 `ETL_TOKEN`에 토큰을 넣고 아래를 실행하면, 배포하기 전에 내 컴퓨터에서 수강 과목과 최근 새 소식 요약을 확인할 수 있습니다. `.env.local`은 git에 올라가지 않습니다.

```bash
npm run check
```

배포합니다.

```bash
vercel deploy --prod
```

값을 화면에 띄우지 않고 환경변수로 넣을 수 있습니다(macOS 기준). eTL에서 토큰을 복사한 직후에 실행합니다.

```bash
pbpaste | vercel env add ETL_TOKEN production --sensitive
```

접속 비밀값은 만들면서 바로 넣고, 동시에 클립보드에 복사합니다. 실행한 직후 메모장에 붙여 넣어 두세요(비서 앱에 등록할 때 쓰는 값).

```bash
openssl rand -hex 32 | tr -d '\n' | tee >(pbcopy) | vercel env add CONNECTOR_SECRET production --sensitive
```

환경변수를 넣은 뒤 `vercel deploy --prod`로 다시 배포합니다.

## 개발

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run dev
```

`npm run dev`는 `http://127.0.0.1:8787/mcp`에 서버를 띄웁니다(`.env.local` 사용).

```
api/mcp.ts           Vercel 함수: 인증 → MCP 처리
api/cron/digest.ts   Vercel 크론: 새 자료 기록 갱신 + 요약 메일
src/canvas.ts        eTL(Canvas) REST 읽기 전용 클라이언트
src/etl.ts           과목·공지·마감·강의자료·새 소식 로직
src/tools.ts         MCP 도구 정의
src/http.ts          인증과 HTTP 진입점
src/state.ts         "처음 본 시각" 기록
src/digest.ts        요약 메일
test/                가짜 eTL을 상대로 한 테스트
```

`vercel.json`의 `"framework": null`은 Vercel이 `src/` 안의 파일을 앱 진입점으로 오인하지 않게 하려는 설정이고, 함수는 eTL과 가까운 서울(`icn1`)에서 실행되도록 지정돼 있습니다.

버그 제보와 개선 제안은 [Issues](https://github.com/LikeACloud7/snu-etl-connector/issues)로 보내 주세요. 제보할 때 토큰, 비밀값, 내 커넥터 주소는 적지 마세요.

## 확인된 범위 (2026-12-12)

- 실제 서울대 eTL의 응답 형태를 확인하고, 그 형태대로 만든 가짜 eTL을 상대로 자동 테스트를 돌립니다.
- Vercel에 배포해 인증 거절, MCP 연결(2025·2026 규격), 도구 호출을 확인했습니다.
- 실제 토큰으로 Claude에 커스텀 커넥터로 등록해 동작하는 것을 확인했습니다.
- **아직 확인하지 못한 것**: Duet의 자동 호출 여부, 요약 메일 실제 발송, 저장소(Upstash)를 연결한 상태의 실사용, Claude 외의 비서 앱.

## 라이선스

[MIT](LICENSE)
