-- Этап 1. Все суммы в тиынах (bigint), проценты в сотых долях процента (int, 10000 = 100%).
-- Приложение подключается ролью carwash_app: она не владеет таблицами и не может обойти RLS.
create schema if not exists app;
grant usage on schema app, public to carwash_app;
revoke create on schema public from public;

create function app.company_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.company_id', true), '')::uuid $$;
create function app.user_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- ---------- Платформа ----------
create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  status text not null default 'active' check (status in ('active','blocked')),
  blocked_reason text,
  created_at timestamptz not null default now()
);
create table users (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^\+[0-9]{10,15}$'),
  name text not null,
  password_hash text not null,
  must_change_password boolean not null default true,
  is_platform boolean not null default false,
  locale text not null default 'ru' check (locale in ('ru','kk')),
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  company_id uuid references companies(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index on sessions(user_id);
create table login_attempts (
  id bigint generated always as identity primary key,
  phone text not null, ip text not null,
  ok boolean not null default false,
  at timestamptz not null default now()
);
create index on login_attempts(phone, at);
create index on login_attempts(ip, at);
create table platform_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references users(id),
  action text not null, company_id uuid references companies(id),
  details jsonb, at timestamptz not null default now()
);

-- ---------- Настройки компании ----------
create table company_settings (
  company_id uuid primary key references companies(id),
  timezone text not null default 'Asia/Almaty',
  currency text not null default 'KZT',
  day_start_minutes int not null default 0 check (day_start_minutes between 0 and 720),
  pay_base text not null default 'after' check (pay_base in ('before','after')),
  max_discount_bp int not null default 1000 check (max_discount_bp between 0 and 10000),
  washer_access boolean not null default true,
  logo bytea, logo_type text,
  setup_done boolean not null default false,
  next_order_no int not null default 1,
  check (octet_length(logo) <= 300000)
);
create table branches (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null, address text not null default '',
  open_time time not null default '09:00', close_time time not null default '21:00',
  active boolean not null default true,
  unique (company_id, id)
);
create table boxes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  name text not null, sort int not null default 0, active boolean not null default true,
  unique (company_id, id), unique (company_id, branch_id, id),
  foreign key (company_id, branch_id) references branches(company_id, id)
);
create table vehicle_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null, name_kk text not null default '',
  sort int not null default 0, active boolean not null default true,
  unique (company_id, id)
);
create table services (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null, name_kk text not null default '',
  kind text not null default 'main' check (kind in ('main','extra')),
  sort int not null default 0, active boolean not null default true,
  unique (company_id, id)
);
create table service_prices (
  company_id uuid not null, service_id uuid not null, vehicle_type_id uuid not null,
  price bigint not null check (price >= 0 and price % 100 = 0),
  duration_min int not null check (duration_min between 1 and 1440),
  primary key (company_id, service_id, vehicle_type_id),
  foreign key (company_id, service_id) references services(company_id, id),
  foreign key (company_id, vehicle_type_id) references vehicle_types(company_id, id)
);
create table payment_methods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null, name_kk text not null default '',
  is_cash boolean not null default false,
  sort int not null default 0, active boolean not null default true,
  unique (company_id, id)
);

-- ---------- Сотрудники ----------
create table pay_schemes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text not null,
  percent_bp int not null default 0 check (percent_bp between 0 and 10000),
  shift_rate bigint not null default 0 check (shift_rate >= 0 and shift_rate % 100 = 0),
  active boolean not null default true,
  unique (company_id, id)
);
create table pay_scheme_rates (
  company_id uuid not null, scheme_id uuid not null, service_id uuid not null,
  percent_bp int not null check (percent_bp between 0 and 10000),
  primary key (company_id, scheme_id, service_id),
  foreign key (company_id, scheme_id) references pay_schemes(company_id, id),
  foreign key (company_id, service_id) references services(company_id, id)
);
create table employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  branch_id uuid,
  user_id uuid references users(id),
  name text not null, phone text,
  role text not null check (role in ('owner','admin','washer')),
  scheme_id uuid, active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, user_id),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, scheme_id) references pay_schemes(company_id, id),
  check (role = 'owner' or branch_id is not null)
);
create index on employees(user_id);

-- ---------- Клиенты ----------
create table clients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id),
  name text, phone text, notes text not null default '',
  created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, phone)
);
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, client_id uuid not null,
  plate text not null, vehicle_type_id uuid,
  created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, plate),
  foreign key (company_id, client_id) references clients(company_id, id),
  foreign key (company_id, vehicle_type_id) references vehicle_types(company_id, id)
);
create table consents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, client_id uuid not null,
  kind text not null check (kind in ('processing','marketing')),
  method text not null check (method in ('admin','qr')),
  text_version text not null,
  given_at timestamptz not null default now(), given_by uuid references users(id),
  withdrawn_at timestamptz,
  foreign key (company_id, client_id) references clients(company_id, id)
);
create index on consents(company_id, client_id);

-- ---------- Заказы ----------
create table orders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  request_id uuid not null,
  no int not null,
  status text not null default 'queued' check (status in ('queued','washing','ready','cancelled')),
  box_id uuid, client_id uuid, vehicle_id uuid,
  vehicle_type_id uuid not null, vehicle_type_name text not null,
  subtotal bigint not null check (subtotal >= 0),
  discount bigint not null default 0 check (discount >= 0),
  total bigint generated always as (subtotal - discount) stored,
  discount_reason text not null default '',
  pay_base text not null check (pay_base in ('before','after')),
  split text not null default 'equal' check (split in ('equal','manual')),
  duration_min int not null default 0,
  comment text not null default '', cancel_reason text,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  started_at timestamptz, ready_at timestamptz, cancelled_at timestamptz,
  business_date date,
  unique (company_id, id), unique (company_id, request_id), unique (company_id, no),
  check (discount <= subtotal),
  check (discount = 0 or length(trim(discount_reason)) > 0),
  check (status <> 'ready' or business_date is not null),
  check (status <> 'cancelled' or length(trim(cancel_reason)) > 0),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, branch_id, box_id) references boxes(company_id, branch_id, id),
  foreign key (company_id, client_id) references clients(company_id, id),
  foreign key (company_id, vehicle_id) references vehicles(company_id, id),
  foreign key (company_id, vehicle_type_id) references vehicle_types(company_id, id)
);
create index on orders(company_id, branch_id, status);
create index on orders(company_id, business_date);
create index on orders(company_id, created_at desc);
-- В одном боксе одновременно моется одна машина.
create unique index one_washing_per_box on orders(company_id, box_id) where status = 'washing' and box_id is not null;

create table order_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, order_id uuid not null, service_id uuid not null,
  name text not null, name_kk text not null default '', kind text not null,
  price bigint not null check (price >= 0), duration_min int not null, sort int not null default 0,
  unique (company_id, order_id, service_id),
  foreign key (company_id, order_id) references orders(company_id, id),
  foreign key (company_id, service_id) references services(company_id, id)
);
create table order_workers (
  company_id uuid not null, order_id uuid not null, employee_id uuid not null,
  sort int not null default 0,
  share_bp int check (share_bp between 0 and 10000),
  scheme jsonb not null,           -- копия условий: {name, percentBp, rates}
  share_amount bigint not null default 0, pay_amount bigint not null default 0,
  primary key (company_id, order_id, employee_id),
  foreign key (company_id, order_id) references orders(company_id, id),
  foreign key (company_id, employee_id) references employees(company_id, id)
);
create index on order_workers(company_id, employee_id);

-- ---------- Деньги: только добавление ----------
create table payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, order_id uuid not null,
  request_id uuid not null,
  method_id uuid not null, amount bigint not null check (amount <> 0),
  kind text not null check (kind in ('payment','refund','reversal')),
  reversal_of uuid, reason text not null default '',
  business_date date not null,
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, request_id), unique (company_id, reversal_of),
  check ((kind = 'reversal') = (reversal_of is not null)),
  check (kind <> 'payment' or amount > 0), check (kind <> 'refund' or amount < 0),
  check (kind = 'payment' or length(trim(reason)) > 0),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, order_id) references orders(company_id, id),
  foreign key (company_id, method_id) references payment_methods(company_id, id),
  foreign key (company_id, reversal_of) references payments(company_id, id)
);
create index on payments(company_id, order_id);
create index on payments(company_id, business_date);

create table payroll_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, employee_id uuid not null,
  request_id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('order','shift','bonus','fine','advance','payout','reversal')),
  amount bigint not null, order_id uuid, reversal_of uuid,
  reason text not null default '', business_date date not null,
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, request_id), unique (company_id, reversal_of),
  check ((kind = 'reversal') = (reversal_of is not null)),
  check (kind not in ('order','shift') or amount >= 0),
  check (kind <> 'bonus' or amount > 0),
  check (kind not in ('fine','advance','payout') or amount < 0),
  check (kind not in ('fine','bonus','reversal') or length(trim(reason)) > 0),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, employee_id) references employees(company_id, id),
  foreign key (company_id, order_id) references orders(company_id, id),
  foreign key (company_id, reversal_of) references payroll_entries(company_id, id)
);
create index on payroll_entries(company_id, employee_id, business_date);
create index on payroll_entries(company_id, order_id);
create index on payroll_entries(company_id, business_date);

-- ---------- Журнал действий ----------
create table audit_log (
  id bigint generated always as identity primary key,
  company_id uuid not null, user_id uuid, at timestamptz not null default now(),
  entity text not null, entity_id text, action text not null,
  old jsonb, new jsonb, reason text not null default ''
);
create index on audit_log(company_id, at desc);
create index on audit_log(company_id, entity, entity_id);

create function app.audit() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare o jsonb; n jsonb; ref jsonb; oo jsonb; nn jsonb;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) - 'logo'; end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) - 'logo'; end if;
  ref := coalesce(n, o);
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, o->k), jsonb_object_agg(k, n->k) into oo, nn
      from jsonb_object_keys(n) k where o->k is distinct from n->k and k <> 'next_order_no';
    if nn is null then return null; end if;
    o := oo; n := nn;
  end if;
  insert into audit_log(company_id, user_id, entity, entity_id, action, old, new, reason)
  values ((ref->>'company_id')::uuid, app.user_id(), tg_table_name,
    coalesce(ref->>'id', ref->>'order_id', ref->>'scheme_id', ref->>'service_id', ref->>'company_id'),
    lower(tg_op), o, n, coalesce(current_setting('app.reason', true), ''));
  return null;
end $$;

-- ---------- RLS, права и журнал для всех таблиц компании ----------
do $$
declare t text;
begin
  foreach t in array array['company_settings','branches','boxes','vehicle_types','services','service_prices',
    'payment_methods','pay_schemes','pay_scheme_rates','employees','clients','vehicles','consents',
    'orders','order_items','order_workers','payments','payroll_entries','audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I for all to carwash_app using (company_id = app.company_id()) with check (company_id = app.company_id())', t);
    if t <> 'audit_log' then
      execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit()', t);
    end if;
    execute format('grant select on %I to carwash_app', t);
  end loop;
  -- Настройки, клиенты и заказы меняются, но не удаляются.
  foreach t in array array['company_settings','branches','boxes','vehicle_types','services','service_prices',
    'payment_methods','pay_schemes','pay_scheme_rates','employees','clients','vehicles','consents',
    'orders','order_items','order_workers'] loop
    execute format('grant insert, update on %I to carwash_app', t);
  end loop;
end $$;
grant delete on order_items, order_workers, pay_scheme_rates, service_prices to carwash_app;
-- Финансовые записи: ни изменения, ни удаления.
grant insert on payments, payroll_entries to carwash_app;

-- companies читается только своя; users напрямую недоступны вовсе.
alter table companies enable row level security;
create policy own on companies for select to carwash_app using (id = app.company_id());
grant select on companies to carwash_app;
alter table users enable row level security;
alter table sessions enable row level security;
alter table login_attempts enable row level security;
alter table platform_log enable row level security;

-- ---------- Дата рабочего дня по времени компании ----------
create function app.business_date(ts timestamptz) returns date language sql stable as $$
  select ((ts at time zone s.timezone) - make_interval(mins => s.day_start_minutes))::date
  from company_settings s where s.company_id = app.company_id() $$;

-- ---------- Вход: функции с правами владельца, единственный путь к users и sessions ----------
create function app.login_allowed(p_phone text, p_ip text) returns boolean
language sql security definer set search_path = public, pg_temp as $$
  select (select count(*) from login_attempts where phone = p_phone and not ok and at > now() - interval '15 minutes'
            and at > coalesce((select max(at) from login_attempts where phone = p_phone and ok), '-infinity')) < 5
     and (select count(*) from login_attempts where ip = p_ip and not ok and at > now() - interval '15 minutes') < 50 $$;
create function app.login_record(p_phone text, p_ip text, p_ok boolean) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into login_attempts(phone, ip, ok) values (p_phone, p_ip, p_ok);
  delete from login_attempts where at < now() - interval '30 days'; $$;
create function app.login_find(p_phone text) returns table(id uuid, password_hash text)
language sql security definer set search_path = public, pg_temp as $$
  select id, password_hash from users where phone = p_phone $$;
create function app.session_create(p_hash text, p_user uuid, p_days int) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from sessions where expires_at < now();
  insert into sessions(token_hash, user_id, company_id, expires_at)
  select p_hash, p_user,
    (select case when count(*) = 1 then min(e.company_id::text)::uuid end from employees e where e.user_id = p_user and e.active),
    now() + make_interval(days => p_days); $$;
create function app.session_get(p_hash text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'userId', u.id, 'name', u.name, 'phone', u.phone, 'locale', u.locale,
    'mustChangePassword', u.must_change_password, 'isPlatform', u.is_platform,
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
       from employees e join companies c on c.id = e.company_id where e.user_id = u.id and e.active), '[]'),
    'member', (select jsonb_build_object('companyId', c.id, 'companyName', c.name, 'blocked', c.status = 'blocked',
        'employeeId', e.id, 'role', e.role, 'branchId', e.branch_id,
        'washerAccess', st.washer_access, 'setupDone', st.setup_done,
        'timezone', st.timezone, 'hasLogo', st.logo is not null, 'maxDiscountBp', st.max_discount_bp)
       from employees e join companies c on c.id = e.company_id join company_settings st on st.company_id = c.id
       where e.user_id = u.id and e.active and e.company_id = s.company_id))
  from sessions s join users u on u.id = s.user_id where s.token_hash = p_hash and s.expires_at > now() $$;
create function app.session_delete(p_hash text) returns void
language sql security definer set search_path = public, pg_temp as $$ delete from sessions where token_hash = p_hash $$;
create function app.session_select_company(p_hash text, p_company uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update sessions s set company_id = p_company where s.token_hash = p_hash and s.expires_at > now()
    and exists (select 1 from employees e where e.user_id = s.user_id and e.company_id = p_company and e.active);
  return found;
end $$;
create function app.session_password(p_hash text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select u.password_hash from sessions s join users u on u.id = s.user_id where s.token_hash = p_hash and s.expires_at > now() $$;
create function app.password_change(p_hash text, p_new text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid;
begin
  select user_id into u from sessions where token_hash = p_hash and expires_at > now();
  if u is null then raise exception 'unauthorized'; end if;
  update users set password_hash = p_new, must_change_password = false where id = u;
  delete from sessions where user_id = u and token_hash <> p_hash;
end $$;
create function app.locale_set(p_hash text, p_locale text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update users set locale = p_locale where id = (select user_id from sessions where token_hash = p_hash and expires_at > now()) $$;

-- Доступ сотрудника. Проверяется, что вызывает владелец этой же компании.
create function app.is_owner() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from employees where company_id = app.company_id() and user_id = app.user_id() and role = 'owner' and active) $$;
create function app.employee_login_create(p_employee uuid, p_phone text, p_password text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid; e employees;
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  select * into e from employees where id = p_employee and company_id = app.company_id() for update;
  if e.id is null then raise exception 'not_found'; end if;
  if e.user_id is not null then raise exception 'login_exists'; end if;
  -- Чужую учётную запись не присоединяем: её пароль мог задать кто-то другой.
  if exists (select 1 from users where phone = p_phone) then raise exception 'phone_taken'; end if;
  insert into users(phone, name, password_hash) values (p_phone, e.name, p_password) returning id into u;
  update employees set user_id = u, phone = p_phone where id = e.id;
end $$;
create function app.employee_password_reset(p_employee uuid, p_password text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid;
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  select user_id into u from employees where id = p_employee and company_id = app.company_id();
  if u is null then raise exception 'not_found'; end if;
  -- Человек работает и в другой компании или управляет платформой: сбросить может только платформа.
  if exists (select 1 from employees where user_id = u and company_id <> app.company_id())
     or exists (select 1 from users where id = u and is_platform) then raise exception 'reset_by_platform'; end if;
  update users set password_hash = p_password, must_change_password = true where id = u;
  delete from sessions where user_id = u;
end $$;
create function app.employee_sessions_drop(p_employee uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  delete from sessions s using employees e where e.id = p_employee and e.company_id = app.company_id()
    and s.user_id = e.user_id and s.company_id = e.company_id;
end $$;
create function app.user_names() returns table(id uuid, name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select e.user_id, e.name from employees e where e.company_id = app.company_id() and e.user_id is not null $$;

-- Действия платформы. Право проверяется по сессии внутри базы.
create function app.platform_user(p_hash text) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u uuid;
begin
  select us.id into u from sessions s join users us on us.id = s.user_id
   where s.token_hash = p_hash and s.expires_at > now() and us.is_platform and not us.must_change_password;
  if u is null then raise exception 'forbidden'; end if;
  return u;
end $$;
create function app.platform_companies(p_hash text) returns table(id uuid, name text, status text, created_at timestamptz, owner_name text, owner_phone text, setup_done boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  return query select c.id, c.name, c.status, c.created_at, o.name, o.phone, st.setup_done
    from companies c left join company_settings st on st.company_id = c.id
    left join lateral (select e.name, us.phone from employees e join users us on us.id = e.user_id
      where e.company_id = c.id and e.role = 'owner' order by e.created_at limit 1) o on true
    order by c.created_at desc;
end $$;
create function app.platform_company_create(p_hash text, p_name text, p_owner text, p_phone text, p_password text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid; c uuid; u uuid;
begin
  a := app.platform_user(p_hash);
  if exists (select 1 from users where phone = p_phone) then raise exception 'phone_taken'; end if;
  insert into companies(name) values (p_name) returning id into c;
  insert into company_settings(company_id) values (c);
  insert into users(phone, name, password_hash) values (p_phone, p_owner, p_password) returning id into u;
  insert into employees(company_id, user_id, name, phone, role) values (c, u, p_owner, p_phone, 'owner');
  insert into platform_log(user_id, action, company_id) values (a, 'company_create', c);
  return c;
end $$;
create function app.platform_company_status(p_hash text, p_company uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid;
begin
  a := app.platform_user(p_hash);
  update companies set status = p_status, blocked_reason = case when p_status = 'blocked' then p_reason end where id = p_company;
  if not found then raise exception 'not_found'; end if;
  insert into platform_log(user_id, action, company_id, details) values (a, 'company_' || p_status, p_company, jsonb_build_object('reason', p_reason));
end $$;
create function app.platform_owner_reset(p_hash text, p_company uuid, p_password text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid; u uuid;
begin
  a := app.platform_user(p_hash);
  select user_id into u from employees where company_id = p_company and role = 'owner' and user_id is not null order by created_at limit 1;
  if u is null then raise exception 'not_found'; end if;
  update users set password_hash = p_password, must_change_password = true where id = u;
  delete from sessions where user_id = u;
  insert into platform_log(user_id, action, company_id) values (a, 'owner_password_reset', p_company);
end $$;
create function app.company_rename(p_name text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  update companies set name = p_name where id = app.company_id();
end $$;

revoke execute on all functions in schema app from public;
grant execute on all functions in schema app to carwash_app;
