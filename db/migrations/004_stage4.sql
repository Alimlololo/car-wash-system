-- Этап 4: тарифы, подписки, выбор филиала. Таблицы платформы приложению напрямую недоступны, только через функции.
alter table branches add column created_at timestamptz not null default now();
alter table sessions add column branch_id uuid references branches(id);

create table plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  price bigint not null check (price >= 0 and price % 100 = 0), -- за один филиал в месяц
  max_branches int check (max_branches > 0), max_employees int check (max_employees > 0), -- пусто: без ограничения
  active boolean not null default true, sort int not null default 0
);
create table subscriptions (
  company_id uuid primary key references companies(id),
  plan_id uuid references plans(id),
  paid_until date -- пусто: без срока
);
create table subscription_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id), plan_id uuid not null references plans(id), request_id uuid not null unique,
  kind text not null default 'payment' check (kind in ('payment','reversal')),
  amount bigint not null, months int not null check (months between 1 and 36), branches int not null,
  period_from date not null, period_to date not null, previous_until date,
  note text not null default '', reversal_of uuid unique references subscription_payments(id),
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  check ((kind = 'reversal') = (reversal_of is not null)), check (kind = 'payment' or length(trim(note)) > 0)
);
create index on subscription_payments(company_id, created_at desc);
insert into plans(name, price, max_branches, max_employees, sort) values ('Старт', 1500000, 1, 10, 0), ('Сеть', 1200000, null, null, 1);
-- Уже работающие компании срока не получают: его назначает владелец платформы.
insert into subscriptions(company_id) select id from companies;
do $$ declare t text; begin
  foreach t in array array['plans','subscriptions','subscription_payments'] loop execute format('alter table %I enable row level security', t); end loop;
end $$;

create function app.platform_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Almaty')::date $$;
-- active, warning (7 дней до конца), grace (7 дней после), expired: только просмотр и выгрузка.
create function app.subscription_state(p_until date) returns text language sql stable as $$
  select case when p_until is null or p_until > app.platform_today() + 7 then 'active' when p_until >= app.platform_today() then 'warning'
    when p_until >= app.platform_today() - 7 then 'grace' else 'expired' end $$;

create or replace function app.session_get(p_hash text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'userId', u.id, 'name', u.name, 'phone', u.phone, 'locale', u.locale,
    'mustChangePassword', u.must_change_password, 'isPlatform', u.is_platform,
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
       from employees e join companies c on c.id = e.company_id where e.user_id = u.id and e.active), '[]'),
    'member', (select jsonb_build_object('companyId', c.id, 'companyName', c.name,
        'blocked', c.status = 'blocked' or app.subscription_state(sb.paid_until) = 'expired',
        'employeeId', e.id, 'role', e.role, 'branchId', e.branch_id,
        'currentBranchId', coalesce(e.branch_id, (select b.id from branches b where b.company_id = c.id and b.active order by (b.id = s.branch_id) desc nulls last, b.created_at, b.id limit 1)),
        'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.created_at, b.id), '[]') from branches b where b.company_id = c.id and b.active and (e.branch_id is null or b.id = e.branch_id)),
        'subscription', case when e.role = 'owner' then jsonb_build_object('state', app.subscription_state(sb.paid_until), 'paidUntil', sb.paid_until) end,
        'washerAccess', st.washer_access, 'setupDone', st.setup_done, 'modules', st.modules,
        'timezone', st.timezone, 'hasLogo', st.logo is not null, 'maxDiscountBp', st.max_discount_bp)
       from employees e join companies c on c.id = e.company_id join company_settings st on st.company_id = c.id left join subscriptions sb on sb.company_id = c.id
       where e.user_id = u.id and e.active and e.company_id = s.company_id))
  from sessions s join users u on u.id = s.user_id where s.token_hash = p_hash and s.expires_at > now() $$;
create function app.session_select_branch(p_hash text, p_branch uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update sessions s set branch_id = p_branch where s.token_hash = p_hash and s.expires_at > now()
    and exists (select 1 from employees e join branches b on b.company_id = e.company_id where e.user_id = s.user_id and e.company_id = s.company_id and e.active and e.role = 'owner' and b.id = p_branch and b.active);
  return found;
end $$;

-- Ограничения тарифа. Блокировка подписки не даёт двум одновременным запросам превысить их.
create function app.check_plan_limits() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p plans; c uuid := app.company_id();
begin
  perform 1 from subscriptions where company_id = c for update;
  select pl.* into p from subscriptions s join plans pl on pl.id = s.plan_id where s.company_id = c;
  if p.max_branches < (select count(*) from branches where company_id = c and active) then raise exception 'plan_branches'; end if;
  if p.max_employees < (select count(*) from employees where company_id = c and active) then raise exception 'plan_employees'; end if;
end $$;
create function app.my_subscription() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c uuid := app.company_id();
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  return (select jsonb_build_object('plan', p.name, 'price', p.price, 'maxBranches', p.max_branches, 'maxEmployees', p.max_employees, 'paidUntil', s.paid_until, 'state', app.subscription_state(s.paid_until),
      'branches', (select count(*) from branches where company_id = c and active), 'employees', (select count(*) from employees where company_id = c and active),
      'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'kind', y.kind, 'amount', y.amount, 'from', y.period_from, 'to', y.period_to, 'at', y.created_at) order by y.created_at desc), '[]') from subscription_payments y where y.company_id = c))
    from subscriptions s left join plans p on p.id = s.plan_id where s.company_id = c);
end $$;

-- ---------- Панель платформы ----------
drop function app.platform_companies(text);
create function app.platform_companies(p_hash text) returns table(id uuid, name text, status text, blocked_reason text, created_at timestamptz, owner_name text, owner_phone text, setup_done boolean,
  plan_id uuid, plan_name text, price bigint, paid_until date, state text, branches int, employees int, last_seen timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  return query select c.id, c.name, c.status, c.blocked_reason, c.created_at, o.name, o.phone, st.setup_done, p.id, p.name, p.price, s.paid_until, app.subscription_state(s.paid_until),
      (select count(*)::int from branches b where b.company_id = c.id and b.active), (select count(*)::int from employees e where e.company_id = c.id and e.active),
      (select max(x.created_at) from sessions x where x.company_id = c.id)
    from companies c left join company_settings st on st.company_id = c.id left join subscriptions s on s.company_id = c.id left join plans p on p.id = s.plan_id
    left join lateral (select e.name, us.phone from employees e join users us on us.id = e.user_id
      where e.company_id = c.id and e.role = 'owner' order by e.created_at limit 1) o on true
    order by c.created_at desc;
end $$;
create function app.platform_plans(p_hash text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'maxBranches', max_branches, 'maxEmployees', max_employees, 'active', active) order by sort, name), '[]') from plans);
end $$;
create function app.platform_plan_save(p_hash text, p_id uuid, p_name text, p_price bigint, p_branches int, p_employees int, p_active boolean, p_sort int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := app.platform_user(p_hash);
begin
  if p_id is null then insert into plans(name, price, max_branches, max_employees, active, sort) values (p_name, p_price, p_branches, p_employees, p_active, p_sort);
  else update plans set name = p_name, price = p_price, max_branches = p_branches, max_employees = p_employees, active = p_active, sort = p_sort where id = p_id;
    if not found then raise exception 'not_found'; end if; end if;
  insert into platform_log(user_id, action, details) values (a, 'plan_save', jsonb_build_object('name', p_name, 'price', p_price, 'active', p_active));
end $$;
create function app.platform_subscription_start(p_hash text, p_company uuid, p_plan uuid, p_days int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  insert into subscriptions(company_id, plan_id, paid_until) values (p_company, p_plan, app.platform_today() + p_days);
end $$;
-- Смена тарифа или срока без оплаты: с причиной и записью в журнал.
create function app.platform_subscription_set(p_hash text, p_company uuid, p_plan uuid, p_until date, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := app.platform_user(p_hash); o subscriptions;
begin
  select * into o from subscriptions where company_id = p_company for update;
  if not found then raise exception 'not_found'; end if;
  update subscriptions set plan_id = p_plan, paid_until = p_until where company_id = p_company;
  insert into platform_log(user_id, action, company_id, details) values (a, 'subscription_set', p_company, jsonb_build_object('from', o.paid_until, 'to', p_until, 'plan', (select name from plans where id = p_plan), 'reason', p_reason));
end $$;
create function app.platform_payment_add(p_hash text, p_company uuid, p_request uuid, p_plan uuid, p_months int, p_amount bigint, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := app.platform_user(p_hash); o subscriptions; f date; t date;
begin
  select * into o from subscriptions where company_id = p_company for update;
  if not found then raise exception 'not_found'; end if;
  if exists (select 1 from subscription_payments where request_id = p_request) then return; end if;
  -- Непросроченная подписка продлевается без потери оставшихся дней.
  f := greatest(coalesce(o.paid_until + 1, app.platform_today()), app.platform_today());
  t := (f + make_interval(months => p_months))::date - 1;
  insert into subscription_payments(company_id, plan_id, request_id, amount, months, branches, period_from, period_to, previous_until, note, created_by)
    values (p_company, p_plan, p_request, p_amount, p_months, (select count(*) from branches where company_id = p_company and active), f, t, o.paid_until, p_note, a);
  update subscriptions set plan_id = p_plan, paid_until = t where company_id = p_company;
  insert into platform_log(user_id, action, company_id, details) values (a, 'subscription_payment', p_company, jsonb_build_object('amount', p_amount, 'to', t));
end $$;
create function app.platform_payment_reverse(p_hash text, p_payment uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := app.platform_user(p_hash); y subscription_payments; s subscriptions;
begin
  select * into y from subscription_payments where id = p_payment and kind = 'payment';
  if not found then raise exception 'not_found'; end if;
  select * into s from subscriptions where company_id = y.company_id for update;
  -- Срок возвращается только если эта оплата его и установила.
  if s.paid_until is distinct from y.period_to then raise exception 'payment_not_last'; end if;
  insert into subscription_payments(company_id, plan_id, request_id, kind, amount, months, branches, period_from, period_to, previous_until, note, reversal_of, created_by)
    values (y.company_id, y.plan_id, gen_random_uuid(), 'reversal', -y.amount, y.months, y.branches, y.period_from, y.period_to, y.previous_until, p_reason, y.id, a);
  update subscriptions set paid_until = y.previous_until where company_id = y.company_id;
  insert into platform_log(user_id, action, company_id, details) values (a, 'subscription_reversal', y.company_id, jsonb_build_object('amount', y.amount, 'reason', p_reason));
end $$;
create function app.platform_company_card(p_hash text, p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  return jsonb_build_object(
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'kind', y.kind, 'plan', p.name, 'amount', y.amount, 'months', y.months, 'branches', y.branches, 'from', y.period_from, 'to', y.period_to, 'note', y.note, 'at', y.created_at,
        'reversed', exists (select 1 from subscription_payments r where r.reversal_of = y.id)) order by y.created_at desc), '[]') from subscription_payments y join plans p on p.id = y.plan_id where y.company_id = p_company),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'action', l.action, 'details', l.details, 'at', l.at, 'by', u.name) order by l.id desc), '[]') from (select * from platform_log where company_id = p_company order by id desc limit 50) l join users u on u.id = l.user_id));
end $$;
create function app.platform_totals(p_hash text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform app.platform_user(p_hash);
  return (select jsonb_build_object('receivedMonth', coalesce(sum(amount) filter (where (created_at at time zone 'Asia/Almaty')::date >= date_trunc('month', app.platform_today())), 0), 'receivedAll', coalesce(sum(amount), 0)) from subscription_payments);
end $$;
revoke execute on all functions in schema app from public;
grant execute on all functions in schema app to carwash_app;
