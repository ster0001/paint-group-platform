-- 20270329 - An accepted option says so on the painter sheet (Tom, 9 Dec 2026).
--
-- 64 Robert Street, Bentleigh: Sean accepted four options (one coat on the
-- skirting, doors and windows of four rooms). wo_apply_selected_options put
-- all ten rows on the work order and the tick list, but each row carried the
-- same name as the two-coat row of that room, so the Hallway read
-- Skirting Boards twice, Flat Door + Frame twice and Panel Door + Frame twice,
-- and Tom could not see the options at all. That job was fixed by hand the
-- same day; this makes every future acceptance do it.
--
-- wo_merge_option_fragment is where EVERY accepted option reaches a work
-- order: accept_estimate and estimate_add_option both go through
-- wo_apply_selected_options, which merges each fragment into wo_snapshot and
-- the estimate woDoc, then copies the new row labels onto wo_surfaces. So
-- naming the row here names it on the sheet, the tick list and the estimate
-- document in one place:
--
--     Skirting Boards - accepted option (1 coat)   (with an em dash)
--     Cleaning - accepted option                   (a line: no coats)
--
-- Only rows the option ADDS are named. A key already on the area is skipped
-- exactly as before, and a label that already says accepted option is left
-- as it is, so a re-run never doubles it. Rows already on work orders are
-- not touched (Robert Street was named by hand).
--
-- Same body as 20270149 (checked against the production function definition
-- on 9 Dec 2026) plus wo_option_row_label. Helpers only: no grants.

set lock_timeout = '15s';

-- ---- the wording, in one place --------------------------------------------
create or replace function public.wo_option_row_label(p_surface jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select case
    when nullif(trim(coalesce(p_surface->>'label', '')), '') is null then p_surface
    when (p_surface->>'label') like '%accepted option%' then p_surface
    else jsonb_set(p_surface, '{label}', to_jsonb(
      trim(p_surface->>'label') || ' — accepted option'
      || case
           when coalesce(nullif(p_surface->>'coats', '')::numeric, 0) > 0 then
             ' (' || (p_surface->>'coats') || ' coat'
             || case when (p_surface->>'coats')::numeric = 1 then '' else 's' end || ')'
           else ''
         end))
  end
$$;
revoke all on function public.wo_option_row_label(jsonb) from public, anon, authenticated;

-- ---- 1a (again). merge one fragment, naming what it adds ------------------
create or replace function public.wo_merge_option_fragment(p_doc jsonb, p_frag jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_doc jsonb := coalesce(p_doc, '{}'::jsonb);
  v_areas jsonb := coalesce(v_doc->'areas', '[]'::jsonb);
  v_mats jsonb := coalesce(v_doc->'materials', '[]'::jsonb);
  fa jsonb; fs jsonb; fm jsonb; da jsonb; dm jsonb;
  i integer; found_i integer; v_keys text[]; v_new jsonb;
  v_pay bigint; v_cond numeric; v_frag_cond numeric;
begin
  -- areas
  for fa in select value from jsonb_array_elements(coalesce(p_frag->'areas', '[]'::jsonb)) loop
    found_i := null;
    for i in 0 .. jsonb_array_length(v_areas) - 1 loop
      if (v_areas->i->>'id') = (fa->>'id') then found_i := i; exit; end if;
    end loop;
    if found_i is null then
      -- A whole new area (an optional room or line): every row in it is the option.
      if jsonb_typeof(fa->'surfaces') = 'array' then
        fa := jsonb_set(fa, '{surfaces}', (
          select coalesce(jsonb_agg(public.wo_option_row_label(s) order by n), '[]'::jsonb)
            from jsonb_array_elements(fa->'surfaces') with ordinality as x(s, n)));
      end if;
      v_areas := v_areas || jsonb_build_array(fa);
    else
      da := v_areas->found_i;
      select coalesce(array_agg(s->>'key'), '{}') into v_keys
        from jsonb_array_elements(coalesce(da->'surfaces', '[]'::jsonb)) s;
      v_new := coalesce(da->'surfaces', '[]'::jsonb);
      for fs in select value from jsonb_array_elements(coalesce(fa->'surfaces', '[]'::jsonb)) loop
        if not ((fs->>'key') = any (v_keys)) then
          v_new := v_new || jsonb_build_array(public.wo_option_row_label(fs));
        end if;
      end loop;
      da := jsonb_set(da, '{surfaces}', v_new);
      -- photos: union, in order
      v_new := coalesce(da->'photos', '[]'::jsonb);
      for fs in select value from jsonb_array_elements(coalesce(fa->'photos', '[]'::jsonb)) loop
        if not (v_new @> jsonb_build_array(fs)) then v_new := v_new || jsonb_build_array(fs); end if;
      end loop;
      da := jsonb_set(da, '{photos}', v_new);
      v_areas := jsonb_set(v_areas, array[found_i::text], da);
    end if;
  end loop;

  -- materials
  for fm in select value from jsonb_array_elements(coalesce(p_frag->'materials', '[]'::jsonb)) loop
    found_i := null;
    for i in 0 .. jsonb_array_length(v_mats) - 1 loop
      dm := v_mats->i;
      if coalesce(dm->>'colourKey', dm->>'product' || '||' || coalesce(dm->>'colourName', ''))
         = coalesce(fm->>'colourKey', fm->>'product' || '||' || coalesce(fm->>'colourName', '')) then
        found_i := i; exit;
      end if;
    end loop;
    if found_i is null then
      v_mats := v_mats || jsonb_build_array(fm);
    else
      dm := v_mats->found_i;
      if (dm->>'litres') is null or (fm->>'litres') is null then
        dm := dm || jsonb_build_object('litres', null, 'coverageMissing', true);
      else
        dm := dm || jsonb_build_object('litres', (dm->>'litres')::numeric + (fm->>'litres')::numeric);
      end if;
      v_mats := jsonb_set(v_mats, array[found_i::text], dm);
    end if;
  end loop;

  v_pay := coalesce((v_doc->>'contractorPaymentCents')::bigint, 0) + coalesce((p_frag->>'contractorPaymentCents')::bigint, 0);
  v_doc := v_doc || jsonb_build_object('areas', v_areas, 'materials', v_mats, 'contractorPaymentCents', v_pay);

  v_frag_cond := coalesce((p_frag->>'conditionHours')::numeric, 0);
  if v_frag_cond <> 0 and (v_doc->'condition') is not null and jsonb_typeof(v_doc->'condition') = 'object' then
    v_cond := coalesce((v_doc->'condition'->>'extraHours')::numeric, 0) + v_frag_cond;
    v_doc := jsonb_set(v_doc, '{condition,extraHours}', to_jsonb(round(v_cond, 2)));
  end if;
  return v_doc;
end $$;
revoke all on function public.wo_merge_option_fragment(jsonb, jsonb) from public, anon, authenticated;

-- ---- read-back: compare to the _expect_ columns before calling this live ---
select
  public.wo_option_row_label('{"label":"Skirting Boards","coats":1}'::jsonb)->>'label' as one_coat,
    'Skirting Boards — accepted option (1 coat)' as _expect_one_coat,
  public.wo_option_row_label('{"label":"Doors","coats":2}'::jsonb)->>'label' as two_coats,
    'Doors — accepted option (2 coats)' as _expect_two_coats,
  public.wo_option_row_label('{"label":"Cleaning","coats":0}'::jsonb)->>'label' as a_line,
    'Cleaning — accepted option' as _expect_line,
  public.wo_option_row_label('{"label":"Doors — accepted option (2 coats)","coats":2}'::jsonb)->>'label' as not_doubled,
    'Doors — accepted option (2 coats)' as _expect_not_doubled,
  jsonb_path_query_array(public.wo_merge_option_fragment(
     '{"areas":[{"id":"1","surfaces":[{"key":"1:1","label":"Walls","coats":2}]}],"contractorPaymentCents":100}'::jsonb,
     '{"areas":[{"id":"1","surfaces":[{"key":"1:1","label":"Walls","coats":2},{"key":"1:2","label":"Doors","coats":1}]}],"contractorPaymentCents":50}'::jsonb
   ), '$.areas[0].surfaces[*].label')::text as merged,
    '["Walls", "Doors — accepted option (1 coat)"]' as _expect_merged,
  has_function_privilege('authenticated', 'public.wo_merge_option_fragment(jsonb, jsonb)', 'execute') as authenticated_can_merge,
    false as _expect_no_grant;

insert into public._prod_migrations(name) values ('20270329000000_wo_option_rows_labelled.sql') on conflict (name) do nothing;
