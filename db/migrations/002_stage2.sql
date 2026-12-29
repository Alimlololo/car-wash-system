-- Этап 2: брони, клиенты, графики, касса, включение модулей.
create extension if not exists btree_gist;

alter table company_settings add column modules jsonb not null default '{"bookings":true,"cash":true,"schedule":true}';

-- ---------- Брони ----------
create table bookings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, request_id uuid not null,
  box_id uuid not null, starts_at timestamptz not null, ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','arrived','cancelled','no_show')),
  client_id uuid, vehicle_id uuid, vehicle_type_id uuid not null,
  comment text not null default '', cancel_reason text not null default '',
  order_id uuid, created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, request_id), unique (company_id, order_id),
  check (ends_at > starts_at and ends_at <= starts_at + interval '24 hours'),
  check ((status = 'arrived') = (order_id is not null)),
  foreign key (company_id, branch_id, box_id) references boxes(company_id, branch_id, id),
  foreign key (company_id, client_id) references clients(company_id, id),
  foreign key (company_id, vehicle_id) references vehicles(company_id, id),
  foreign key (company_id, vehicle_type_id) references vehicle_types(company_id, id),
  foreign key (company_id, order_id) references orders(company_id, id),
  -- Две действующие брони на один бокс не могут пересечься ни при каких одновременных запросах.
  constraint booking_overlap exclude using gist (company_id with =, box_id with =, tstzrange(starts_at, ends_at) with &&)
    where (status in ('booked','arrived'))
);
create index on bookings(company_id, branch_id, starts_at);
create index on bookings(company_id, client_id);
create table booking_items (
  company_id uuid not null, booking_id uuid not null, service_id uuid not null, sort int not null default 0,
  primary key (company_id, booking_id, service_id),
  foreign key (company_id, booking_id) references bookings(company_id, id),
  foreign key (company_id, service_id) references services(company_id, id)
);

-- ---------- Клиенты ----------
alter table clients add column erase_requested_at timestamptz, add column erased_at timestamptz;
alter table vehicles alter column plate drop not null;
create index on orders(company_id, client_id);
create table client_links (
  token_hash text primary key, company_id uuid not null, client_id uuid not null,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '1 year',
  foreign key (company_id, client_id) references clients(company_id, id)
);

-- ---------- График и выходы ----------
create table work_shifts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null, employee_id uuid not null,
  date date not null, start_time time, end_time time,
  check_in_at timestamptz, check_out_at timestamptz,
  unique (company_id, id), unique (company_id, employee_id, date),
  check ((start_time is null) = (end_time is null)),
  check (start_time is not null or check_in_at is not null),
  check (check_out_at is null or check_out_at >= check_in_at),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, employee_id) references employees(company_id, id)
);
create index on work_shifts(company_id, branch_id, date);

-- ---------- Касса ----------
create table cash_shifts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid not null,
  opened_by uuid not null references users(id), opened_at timestamptz not null default now(),
  opening_amount bigint not null check (opening_amount >= 0),
  closed_by uuid references users(id), closed_at timestamptz,
  expected_amount bigint, counted_amount bigint check (counted_amount >= 0),
  difference bigint generated always as (counted_amount - expected_amount) stored,
  close_note text not null default '',
  unique (company_id, id),
  foreign key (company_id, branch_id) references branches(company_id, id),
  check ((closed_at is null) = (counted_amount is null) and (closed_at is null) = (expected_amount is null) and (closed_at is null) = (closed_by is null)),
  check (closed_at is null or counted_amount = expected_amount or length(trim(close_note)) > 0)
);
create unique index one_open_cash_shift on cash_shifts(company_id, branch_id) where closed_at is null;
create index on cash_shifts(company_id, opened_at desc);
create table cash_movements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, cash_shift_id uuid not null, request_id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('in','out','payroll','reversal')),
  amount bigint not null check (amount <> 0),
  payroll_entry_id uuid, reversal_of uuid, reason text not null check (length(trim(reason)) > 0),
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, request_id), unique (company_id, reversal_of),
  check ((kind = 'reversal') = (reversal_of is not null)),
  check (kind <> 'in' or amount > 0), check (kind not in ('out','payroll') or amount < 0),
  foreign key (company_id, cash_shift_id) references cash_shifts(company_id, id),
  foreign key (company_id, payroll_entry_id) references payroll_entries(company_id, id),
  foreign key (company_id, reversal_of) references cash_movements(company_id, id)
);
create index on cash_movements(company_id, cash_shift_id);
alter table payments add column cash_shift_id uuid,
  add foreign key (company_id, cash_shift_id) references cash_shifts(company_id, id);
create index on payments(company_id, cash_shift_id);

-- Закрытая смена неизменна, и новые деньги в неё не попадают.
create function app.cash_shift_frozen() returns trigger language plpgsql as $$
begin
  if old.closed_at is not null then raise exception 'cash_shift_closed'; end if;
  return new;
end $$;
create trigger frozen before update on cash_shifts for each row execute function app.cash_shift_frozen();
create function app.cash_shift_open_only() returns trigger language plpgsql as $$
begin
  if new.cash_shift_id is not null and not exists (select 1 from cash_shifts where id = new.cash_shift_id and closed_at is null) then
    raise exception 'cash_shift_closed'; end if;
  return new;
end $$;
create trigger open_only before insert on cash_movements for each row execute function app.cash_shift_open_only();
create trigger open_only before insert on payments for each row execute function app.cash_shift_open_only();

-- ---------- Изоляция, права, журнал ----------
do $$
declare t text;
begin
  foreach t in array array['bookings','booking_items','client_links','work_shifts','cash_shifts','cash_movements'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I for all to carwash_app using (company_id = app.company_id()) with check (company_id = app.company_id())', t);
    if t not in ('client_links','booking_items') then
      execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit()', t);
    end if;
    execute format('grant select, insert on %I to carwash_app', t);
  end loop;
end $$;
grant update on bookings, work_shifts, cash_shifts to carwash_app;
grant delete on booking_items, work_shifts to carwash_app;

-- ---------- Страница клиента по ссылке: только согласия, без других данных ----------
create function app.public_consent_get(p_hash text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('company', co.name, 'phoneEnd', right(c.phone, 4), 'eraseRequested', c.erase_requested_at is not null,
    'processing', exists (select 1 from consents x where x.client_id = c.id and x.company_id = c.company_id and x.kind = 'processing' and x.withdrawn_at is null),
    'marketing', exists (select 1 from consents x where x.client_id = c.id and x.company_id = c.company_id and x.kind = 'marketing' and x.withdrawn_at is null))
  from client_links l join clients c on c.id = l.client_id and c.company_id = l.company_id join companies co on co.id = c.company_id
  where l.token_hash = p_hash and l.expires_at > now() and c.erased_at is null $$;
create function app.public_consent_set(p_hash text, p_kind text, p_given boolean, p_version text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare l client_links;
begin
  select k.* into l from client_links k join clients c on c.id = k.client_id and c.company_id = k.company_id
    where k.token_hash = p_hash and k.expires_at > now() and c.erased_at is null;
  if l.token_hash is null then raise exception 'not_found'; end if;
  perform 1 from clients where id = l.client_id for update;
  if p_given then
    -- Подтверждение самим клиентом заменяет отметку администратора.
    if not exists (select 1 from consents where client_id = l.client_id and kind = p_kind and withdrawn_at is null and method = 'qr') then
      update consents set withdrawn_at = now() where client_id = l.client_id and kind = p_kind and withdrawn_at is null;
      insert into consents(company_id, client_id, kind, method, text_version) values (l.company_id, l.client_id, p_kind, 'qr', p_version);
    end if;
    if p_kind = 'processing' then update clients set erase_requested_at = null where id = l.client_id and erase_requested_at is not null; end if;
  else
    update consents set withdrawn_at = now() where client_id = l.client_id and withdrawn_at is null and (kind = p_kind or p_kind = 'processing');
    if p_kind = 'processing' then update clients set erase_requested_at = coalesce(erase_requested_at, now()) where id = l.client_id; end if;
  end if;
end $$;

-- Обезличивание: суммы и история остаются, имя, телефон, номера и заметки стираются, в том числе из журнала.
create function app.client_erase(p_client uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c uuid := app.company_id(); keys text[] := array['name','phone','notes','plate','comment']; ids text[];
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  perform 1 from clients where id = p_client and company_id = c and erased_at is null for update;
  if not found then raise exception 'not_found'; end if;
  if exists (select 1 from orders where company_id = c and client_id = p_client and status in ('queued','washing'))
     or exists (select 1 from bookings where company_id = c and client_id = p_client and status = 'booked') then raise exception 'client_busy'; end if;
  update clients set name = null, phone = null, notes = '', erased_at = now(), erase_requested_at = null where id = p_client;
  update vehicles set plate = null where company_id = c and client_id = p_client;
  update orders set comment = '' where company_id = c and client_id = p_client and comment <> '';
  update bookings set comment = '' where company_id = c and client_id = p_client and comment <> '';
  update consents set withdrawn_at = now() where company_id = c and client_id = p_client and withdrawn_at is null;
  delete from client_links where company_id = c and client_id = p_client;
  ids := array(select p_client::text union select id::text from vehicles where company_id = c and client_id = p_client
    union select id::text from orders where company_id = c and client_id = p_client union select id::text from bookings where company_id = c and client_id = p_client);
  update audit_log a set
    old = case when a.old ?| keys then a.old || (select jsonb_object_agg(k, '***') from unnest(keys) k where a.old ? k) else a.old end,
    new = case when a.new ?| keys then a.new || (select jsonb_object_agg(k, '***') from unnest(keys) k where a.new ? k) else a.new end
  where a.company_id = c and a.entity in ('clients','vehicles','orders','bookings') and a.entity_id = any(ids);
end $$;

create or replace function app.session_get(p_hash text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'userId', u.id, 'name', u.name, 'phone', u.phone, 'locale', u.locale,
    'mustChangePassword', u.must_change_password, 'isPlatform', u.is_platform,
    'companies', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
       from employees e join companies c on c.id = e.company_id where e.user_id = u.id and e.active), '[]'),
    'member', (select jsonb_build_object('companyId', c.id, 'companyName', c.name, 'blocked', c.status = 'blocked',
        'employeeId', e.id, 'role', e.role, 'branchId', e.branch_id,
        'washerAccess', st.washer_access, 'setupDone', st.setup_done, 'modules', st.modules,
        'timezone', st.timezone, 'hasLogo', st.logo is not null, 'maxDiscountBp', st.max_discount_bp)
       from employees e join companies c on c.id = e.company_id join company_settings st on st.company_id = c.id
       where e.user_id = u.id and e.active and e.company_id = s.company_id))
  from sessions s join users u on u.id = s.user_id where s.token_hash = p_hash and s.expires_at > now() $$;

revoke execute on all functions in schema app from public;
grant execute on all functions in schema app to carwash_app;
