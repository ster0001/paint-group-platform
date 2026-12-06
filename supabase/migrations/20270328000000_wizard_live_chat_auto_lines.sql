-- 20270328 · Wizard live chat: automatic chat lines, the new-enquiry alert routing,
-- and wizard estimates no longer born ticked as online estimates (Tom, 6 Dec 2026).
--
-- 1. ONLINE ESTIMATE IS NOT AUTOMATIC. Tom: please remove auto ticking all paint
--    home as online estimates. The BEFORE INSERT trigger from 20270322 is dropped
--    with its function, and the estimates that trigger and its backfill ticked
--    (source = customer_intake) are unticked ONCE, only while this file has no row
--    in _prod_migrations, so a second paste never unticks one the office has since
--    ticked by hand. The tick box in the builder and estimate_set_online stay.
--
-- 2. AUTOMATIC CHAT LINES ARE THEIR OWN KIND. estimate_messages.via gains the value
--    auto: the welcome line put on the chat when the range shows, and the reply
--    stored when a customer writes while the office is closed. Every reader that
--    asks whether a PERSON has replied filters them out, and the CRM mirror does
--    not copy them, so an automatic line can never make an unanswered customer
--    look answered.
--
-- 3. WHO HEARS ABOUT A NEW ONLINE ENQUIRY. The new staff alert office_lead_details
--    goes to each staff login by its own routing (profiles.staff_notify). So that
--    it reaches somebody from the first minute, everyone routed for visit requests
--    (else for estimate chat messages) gets the same email / text ticks for the new
--    alert, ONCE, guarded the same way. Change it under Settings, Staff logins.
--
-- Converges on a re-run. No table created, so no new RLS policy.
set lock_timeout = '15s';

-- ---- 1 · wizard estimates are not born ticked ------------------------------------
drop trigger if exists estimates_online_default on public.estimates;
drop function if exists public.estimates_online_default();

update public.estimates
   set online_estimate = false
 where source = 'customer_intake'
   and online_estimate
   and not exists (select 1 from public._prod_migrations where name = '20270328000000_wizard_live_chat_auto_lines.sql');

-- ---- 2 · automatic chat lines ----------------------------------------------------
alter table public.estimate_messages drop constraint if exists estimate_messages_via_check;
alter table public.estimate_messages add constraint estimate_messages_via_check check (via in ('chat', 'email', 'sms', 'auto'));

-- The mirror into the CRM thread, as 20270314 left it, plus: an automatic line is not copied.
create or replace function public.estimate_messages_mirror()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_account uuid;
begin
  -- 20270314: a routed reply was recorded in messages first; do not copy it back.
  if new.source_message_id is not null then return new; end if;
  -- 20270328: an automatic line is not something a person sent.
  if new.via = 'auto' then return new; end if;
  select account_id into v_account from public.estimates where id = new.estimate_id;
  insert into public.messages (account_id, channel, direction, body, provider, provider_message_id, estimate_id, status, occurred_at,
                               from_address, meta)
  values (v_account, 'portal', case when new.direction = 'customer' then 'in' else 'out' end, new.body, 'portal',
          'estimate_messages:' || new.id, new.estimate_id, case when new.direction = 'customer' then 'received' else 'sent' end,
          new.created_at, null, jsonb_build_object('authorName', new.author_name))
  on conflict (provider, provider_message_id) where provider_message_id is not null do nothing;
  return new;
end $$;

-- ---- 3 · the new alert starts with the visit-request routing ---------------------
update public.profiles
   set staff_notify = staff_notify || jsonb_build_object('office_lead_details',
         coalesce(staff_notify -> 'office_visit_request', staff_notify -> 'office_estimate_chat'))
 where role = 'staff'
   and not (staff_notify ? 'office_lead_details')
   and coalesce(staff_notify -> 'office_visit_request', staff_notify -> 'office_estimate_chat') is not null
   and not exists (select 1 from public._prod_migrations where name = '20270328000000_wizard_live_chat_auto_lines.sql');

-- ---- read-back: ONE row, compare each value to its _expect_ ----------------------
select
  (select count(*) from pg_trigger where tgrelid = 'public.estimates'::regclass and tgname = 'estimates_online_default' and not tgisinternal) as online_trigger, 0 as _expect_online_trigger,
  (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'estimates_online_default') as online_function, 0 as _expect_online_function,
  (select count(*) from public.estimates where source = 'customer_intake' and online_estimate) as wizard_estimates_ticked, '0 on the first run' as _expect_wizard_estimates_ticked,
  (select position('auto' in pg_get_constraintdef(oid)) > 0 from pg_constraint where conrelid = 'public.estimate_messages'::regclass and conname = 'estimate_messages_via_check') as via_allows_auto, true as _expect_via_allows_auto,
  (select position('new.via = ''auto''' in prosrc) > 0 from pg_proc where oid = 'public.estimate_messages_mirror()'::regprocedure) as mirror_skips_auto, true as _expect_mirror_skips_auto,
  (select count(*) from public.profiles where role = 'staff' and staff_notify -> 'office_lead_details' ? 'email') as staff_emailed_for_new_enquiry, 'who gets the email (0 = the office address only)' as _expect_staff_emailed_for_new_enquiry,
  (select count(*) from public.profiles where role = 'staff' and staff_notify -> 'office_lead_details' ? 'sms') as staff_texted_for_new_enquiry, 'who gets the text (0 = NOBODY is texted until a login is ticked)' as _expect_staff_texted_for_new_enquiry;

insert into public._prod_migrations(name) values ('20270328000000_wizard_live_chat_auto_lines.sql') on conflict (name) do nothing;
