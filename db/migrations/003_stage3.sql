-- Этап 3: расходы, шаблоны и журнал сообщений, выгрузки.
create table expense_categories (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies(id),
  name text not null, name_kk text not null default '', sort int not null default 0, active boolean not null default true,
  unique (company_id, id), unique (company_id, name)
);
create table expenses (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, branch_id uuid, -- пусто: общий расход компании
  category_id uuid not null, request_id uuid not null default gen_random_uuid(),
  kind text not null default 'expense' check (kind in ('expense','reversal')),
  amount bigint not null check (amount <> 0), date date not null,
  note text not null default '', reversal_of uuid, reason text not null default '',
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id), unique (company_id, request_id), unique (company_id, reversal_of),
  check ((kind = 'reversal') = (reversal_of is not null)), check ((kind = 'expense') = (amount > 0)),
  check (kind = 'expense' or length(trim(reason)) > 0),
  foreign key (company_id, branch_id) references branches(company_id, id),
  foreign key (company_id, category_id) references expense_categories(company_id, id),
  foreign key (company_id, reversal_of) references expenses(company_id, id)
);
create index on expenses(company_id, date);

alter table cash_movements add column expense_id uuid, add foreign key (company_id, expense_id) references expenses(company_id, id),
  drop constraint cash_movements_kind_check, add constraint cash_movements_kind_check check (kind in ('in','out','payroll','expense','reversal')),
  drop constraint cash_movements_check2, add constraint cash_movements_check2 check (kind not in ('out','payroll','expense') or amount < 0);

create table message_templates (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies(id),
  name text not null, purpose text not null check (purpose in ('service','marketing')),
  body text not null, body_kk text not null default '', sort int not null default 0, active boolean not null default true,
  unique (company_id, id), unique (company_id, name)
);
-- Журнал без текста: хранить в нём личные данные незачем. Поля канала готовы для WhatsApp Business API.
create table messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, client_id uuid not null, template_id uuid not null,
  purpose text not null check (purpose in ('service','marketing')),
  channel text not null, status text not null, provider_id text, error text,
  created_by uuid not null references users(id), created_at timestamptz not null default now(),
  unique (company_id, id),
  foreign key (company_id, client_id) references clients(company_id, id),
  foreign key (company_id, template_id) references message_templates(company_id, id)
);
create index on messages(company_id, client_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['expense_categories','expenses','message_templates','messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant on %I for all to carwash_app using (company_id = app.company_id()) with check (company_id = app.company_id())', t);
    if t <> 'messages' then execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit()', t); end if;
    execute format('grant select, insert on %I to carwash_app', t);
  end loop;
end $$;
grant update on expense_categories, message_templates to carwash_app;
create index if not exists orders_report on orders(company_id, business_date) where status = 'ready';

create function app.seed_stage3(c uuid) returns void language sql as $$
  insert into expense_categories(company_id, name, name_kk, sort) values
    (c, 'Химия', 'Химия', 0), (c, 'Вода и канализация', 'Су және кәріз', 1), (c, 'Электричество', 'Электр қуаты', 2), (c, 'Аренда', 'Жалға алу', 3),
    (c, 'Ремонт и оборудование', 'Жөндеу және жабдық', 4), (c, 'Реклама', 'Жарнама', 5), (c, 'Налоги', 'Салықтар', 6), (c, 'Прочее', 'Басқа', 7);
  insert into message_templates(company_id, name, purpose, body, body_kk, sort) values
    (c, 'Машина готова', 'service', 'Здравствуйте, {имя}! Ваша машина {номер} готова. Ждём вас, {автомойка}.', 'Сәлеметсіз бе, {имя}! {номер} көлігіңіз дайын. Сізді күтеміз, {автомойка}.', 0),
    (c, 'Напоминание о брони', 'service', 'Здравствуйте, {имя}! Напоминаем о записи на мойку {время}. {автомойка}.', 'Сәлеметсіз бе, {имя}! Жууға жазылғаныңызды еске саламыз: {время}. {автомойка}.', 1),
    (c, 'Давно не виделись', 'marketing', 'Здравствуйте, {имя}! Давно вас не видели. Приезжайте на мойку, будем рады. {автомойка}.', 'Сәлеметсіз бе, {имя}! Көптен көріспедік. Көлігіңізді жууға келіңіз, қуана қарсы аламыз. {автомойка}.', 2) $$;
do $$ declare c uuid; begin for c in select id from companies loop perform app.seed_stage3(c); end loop; end $$;

-- Выгрузка личных и финансовых данных остаётся в журнале.
create function app.log_export(p_kind text, p_details jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not app.is_owner() then raise exception 'forbidden'; end if;
  insert into audit_log(company_id, user_id, entity, entity_id, action, new) values (app.company_id(), app.user_id(), 'export', p_kind, 'insert', p_details);
end $$;
revoke execute on all functions in schema app from public;
grant execute on all functions in schema app to carwash_app;
