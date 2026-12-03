-- 졸업영어 내비 DB 구조. Supabase SQL Editor에 통째로 붙여넣고 Run 하면 된다.
-- 여러 번 실행해도 안전하다 (이미 있으면 건너뛴다).

-- 운영자가 등록한 공지 주소. 매일 한 번 다시 확인한다.
create table if not exists sources (
  id uuid primary key default gen_random_uuid(),
  url text not null unique,
  label text,
  auto_check boolean not null default true,
  last_hash text,
  last_checked_at timestamptz,
  last_changed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);

-- AI가 뽑은 결과. 운영자가 승인해야 아래 표들에 반영된다.
create table if not exists extractions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references sources(id) on delete set null,
  source_url text,
  source_hash text,
  result jsonb not null,
  checked jsonb not null,
  all_ok boolean not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

-- 승인된 시험 회차 일정.
create table if not exists exam_sessions (
  id uuid primary key default gen_random_uuid(),
  exam text not null,
  round text not null,
  campus text,
  registration_start date,
  registration_deadline date not null,
  test_dates date[] not null,
  score_release_date date not null,
  evidence text,
  extraction_id uuid references extractions(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (exam, round)
);

-- 수시 응시형 시험의 규칙 (시험일 + N일 = 성적 발표).
create table if not exists rolling_rules (
  exam text primary key,
  register_lead_days integer,
  result_days integer not null,
  evidence text,
  extraction_id uuid references extractions(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 졸업인증 대체프로그램 일정.
create table if not exists programs (
  id uuid primary key default gen_random_uuid(),
  title text not null unique,
  apply_from date not null,
  apply_to date not null,
  class_from date not null,
  class_to date not null,
  evidence text,
  extraction_id uuid references extractions(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 알림을 신청한 학생. 이름과 학번 전체는 받지 않는다.
create table if not exists subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  token text not null unique,
  admission_year integer not null,
  dept text,
  term_id text not null,
  exams text[] not null default '{}',
  progress jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unsubscribed_at timestamptz
);
create index if not exists subscribers_email_idx on subscribers (email);

-- 보낸 알림 기록. 같은 알림을 두 번 보내지 않게 한다.
create table if not exists notification_log (
  id uuid primary key default gen_random_uuid(),
  subscriber_id uuid not null references subscribers(id) on delete cascade,
  kind text not null,
  target_key text not null,
  sent_at timestamptz not null default now(),
  unique (subscriber_id, kind, target_key)
);

-- 모든 표를 잠근다. 정책을 만들지 않으므로 공개 키로는 아무것도 읽거나 쓸 수 없고,
-- 서버가 쓰는 비밀 키만 접근한다.
alter table sources enable row level security;
alter table extractions enable row level security;
alter table exam_sessions enable row level security;
alter table rolling_rules enable row level security;
alter table programs enable row level security;
alter table subscribers enable row level security;
alter table notification_log enable row level security;

grant all on sources, extractions, exam_sessions, rolling_rules, programs, subscribers, notification_log
  to service_role;

-- 익명 사용 기록. 어느 단계까지 갔는지와 고른 학번·학과·졸업 학기·시험만 남긴다.
-- 이메일, 이름, 접속 주소는 남기지 않는다. visit_id 는 화면을 열 때마다 새로 만드는 임의 값이다.
create table if not exists usage_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visit_id uuid not null,
  step text not null,
  admission_year integer,
  dept text,
  term_id text,
  exams text[] not null default '{}'
);
create index if not exists usage_events_visit on usage_events (visit_id, created_at);
alter table usage_events enable row level security;
grant all on usage_events to service_role;
