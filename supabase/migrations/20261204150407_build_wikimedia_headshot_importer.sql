-- Wikimedia Commons portrait discovery. Administrator-only, small resumable batches.
-- Official P12539 is a retired identifier scheme, so use exact English label/alias,
-- association-football occupation and matching full date of birth.
alter table public.hl_player_headshots drop constraint hl_player_headshots_thumbnail_url_check;
alter table public.hl_player_headshots add constraint hl_player_headshots_thumbnail_url_check
  check(thumbnail_url is null or thumbnail_url ~ '^https://(upload|thumb)[.]wikimedia[.]org/wikipedia/commons/');

create function hl_import.decode_wiki_file(p_encoded text)
returns text language plpgsql immutable strict security invoker set search_path='' as $fn$
declare part text; bytes bytea:=''::bytea;
begin
  if length(p_encoded)>1500 then return null;end if;
  for part in select m[1] from regexp_matches(p_encoded,'(%[0-9A-Fa-f]{2}|[^%]|%)','g') m loop
    bytes:=bytes||case when part ~ '^%[0-9A-Fa-f]{2}$' then decode(substr(part,2),'hex') else convert_to(part,'UTF8') end;
  end loop;
  return convert_from(bytes,'UTF8');
exception when others then return null;
end;
$fn$;

create function hl_import.import_headshot_batch(p_limit integer default 25)
returns jsonb language plpgsql volatile security invoker set search_path='' as $fn$
declare
  selected jsonb; bindings jsonb; candidates jsonb:='[]'; batch jsonb;
  rowdata jsonb; candidate jsonb; page jsonb; info jsonb; meta jsonb; response jsonb;
  http_status integer; body text; q text; titles text; person_id text; file_name text;
  license text; license_name text; author_text text; restrictions text; source text; original text; thumb text;
  width_px integer; height_px integer; matched integer; checked integer:=0; review_count integer:=0;
  missing_count integer:=0; blocked_count integer:=0; idx integer:=0; reason text;
begin
  if p_limit is null or p_limit not between 1 and 40 then return jsonb_build_object('error','invalid_batch_size');end if;
  if not pg_try_advisory_xact_lock(83117021) then return jsonb_build_object('error','import_busy');end if;
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into selected from (
    select p.slug,p.name,p.birth_date from public.players p join public.hl_player_headshots h on h.player_slug=p.slug
    where h.status='missing' and h.checked_at is null and p.birth_date is not null
    order by p.appearances desc nulls last,p.slug limit p_limit
  ) x;
  if jsonb_array_length(selected)=0 then return jsonb_build_object('checked',0,'message','No unchecked players remain');end if;
  perform hl_import.http_set_curlopt('CURLOPT_USERAGENT','HigherLowerPortraits/1.0 (https://github.com/MaviUK/higherlower)');
  perform hl_import.http_set_curlopt('CURLOPT_TIMEOUT_MS','14000');
  select 'SELECT DISTINCT ?input ?person ?dob ?image WHERE { VALUES ?input { '||
     string_agg(to_json(x->>'name')::text||'@en',' ')||
     ' } ?person (rdfs:label|skos:altLabel) ?input; wdt:P31 wd:Q5; wdt:P106 wd:Q937857; wdt:P569 ?dob. OPTIONAL { ?person wdt:P18 ?image. } }'
     into q from jsonb_array_elements(selected) x;
  select status,content into http_status,body from hl_import.http_get('https://query.wikidata.org/sparql',jsonb_build_object('query',q,'format','json'));
  if http_status<>200 then return jsonb_build_object('error','wikidata_http','status',http_status);end if;
  bindings:=body::jsonb->'results'->'bindings';
  if jsonb_typeof(bindings) is distinct from 'array' then return jsonb_build_object('error','wikidata_invalid_response');end if;
  for rowdata in select value from jsonb_array_elements(selected) loop
    select count(distinct b->'person'->>'value') into matched from jsonb_array_elements(bindings)b
     where b->'input'->>'value'=rowdata->>'name' and left(b->'dob'->>'value',10)=rowdata->>'birth_date'
      and b->'person'->>'value' ~ '^https?://www[.]wikidata[.]org/entity/Q[1-9][0-9]*$';
    if matched<>1 then
      update public.hl_player_headshots set checked_at=now(),status='missing',
        review_notes=case when matched=0 then 'No exact English name/alias and birth-date match; manual lookup required.' else 'Multiple matching entities; manual identity review required.' end
       where player_slug=rowdata->>'slug' and status='missing' and checked_at is null;
      checked:=checked+1;missing_count:=missing_count+1;continue;
    end if;
    select regexp_replace(b->'person'->>'value','^.*/',''),hl_import.decode_wiki_file(regexp_replace(b->'image'->>'value','^https?://commons[.]wikimedia[.]org/wiki/Special:FilePath/',''))
       into person_id,file_name
     from jsonb_array_elements(bindings)b
     where b->'input'->>'value'=rowdata->>'name' and left(b->'dob'->>'value',10)=rowdata->>'birth_date'
     order by (b->'image'->>'value' ~* 'cropped') desc nulls last,b->'image'->>'value' nulls last limit 1;
    if file_name is null or file_name='' or length(file_name)>255 or file_name ~ '[|<>]' or file_name !~* '[.](jpe?g|png|webp)$' then
      update public.hl_player_headshots set wikidata_id=person_id,checked_at=now(),status='missing',
        identity_evidence=jsonb_build_object('method','exact English label/alias and DOB; football occupation','name',rowdata->>'name','birth_date',rowdata->>'birth_date'),
        review_notes='Matched player but no supported P18 portrait; manual Commons search required.'
       where player_slug=rowdata->>'slug' and status='missing' and checked_at is null;
      checked:=checked+1;missing_count:=missing_count+1;continue;
    end if;
    candidates:=candidates||jsonb_build_array(rowdata||jsonb_build_object('wikidata_id',person_id,'commons_file','File:'||replace(file_name,'_',' ')));
  end loop;
  -- Commons extmetadata is expensive; request at most five files at a time, serially.
  while idx<jsonb_array_length(candidates) loop
    select jsonb_agg(value),string_agg(value->>'commons_file','|') into batch,titles
      from (select value from jsonb_array_elements(candidates) with ordinality e(value,ord) where ord>idx and ord<=idx+5 order by ord) x;
    select status,content into http_status,body from hl_import.http_get('https://commons.wikimedia.org/w/api.php',
      jsonb_build_object('action','query','format','json','formatversion','2','titles',titles,'prop','imageinfo',
        'iiprop','url|size|mime|extmetadata','iiurlwidth','320','iiextmetadatalanguage','en',
        'iiextmetadatafilter','Artist|LicenseShortName|LicenseUrl|UsageTerms|Restrictions|AttributionRequired','maxlag','5'));
    if http_status<>200 then return jsonb_build_object('error','commons_http','status',http_status,'checked',checked,'needs_review',review_count,'missing',missing_count,'blocked',blocked_count);end if;
    response:=body::jsonb;
    if response?'error' or jsonb_typeof(response->'query'->'pages') is distinct from 'array' then
      return jsonb_build_object('error','commons_unavailable_or_rate_limited','checked',checked,'needs_review',review_count,'missing',missing_count,'blocked',blocked_count);
    end if;
    for candidate in select value from jsonb_array_elements(batch) loop
      select x into page from jsonb_array_elements(response->'query'->'pages') x where replace(x->>'title','_',' ')=candidate->>'commons_file' limit 1;
      info:=page->'imageinfo'->0;meta:=info->'extmetadata';
      license:=nullif(btrim(meta->'LicenseUrl'->>'value'),'');
      if license is not null then license:=regexp_replace(license,'^http:','https:');license:=rtrim(license,'/')||'/';end if;
      license_name:=nullif(btrim(meta->'LicenseShortName'->>'value'),'');
      author_text:=nullif(btrim(regexp_replace(coalesce(meta->'Artist'->>'value',''),'<[^>]*>','','g')),'');
      restrictions:=nullif(btrim(meta->'Restrictions'->>'value'),'');
      source:=info->>'descriptionurl';original:=info->>'url';thumb:=info->>'thumburl';
      width_px:=nullif(info->>'width','')::integer;height_px:=nullif(info->>'height','')::integer;
      reason:=null;
      if info is null or page?'missing' then reason:='Commons file missing or metadata unavailable.';
      elsif coalesce(info->>'mime','') not in ('image/jpeg','image/png','image/webp') then reason:='Unsupported image format.';
      elsif coalesce(source,'') !~ '^https://commons[.]wikimedia[.]org/wiki/File:' or coalesce(original,'') !~ '^https://upload[.]wikimedia[.]org/wikipedia/commons/' or coalesce(thumb,'') !~ '^https://(upload|thumb)[.]wikimedia[.]org/wikipedia/commons/' then reason:='Unverified Commons image or thumbnail URL.';
      elsif author_text is null or lower(author_text) in ('unknown','unknown author','anonymous') or license_name is null
          or coalesce(license,'') !~ '^https://creativecommons[.]org/(licenses/(by|by-sa)/(2[.]0|2[.]5|3[.]0|4[.]0)/|publicdomain/zero/1[.]0/)$' then reason:='Missing creator or unsupported licence; manual review needed.';
      elsif restrictions is not null then reason:='Commons reports additional restrictions; manual review required.';
      elsif coalesce(width_px,0)<160 or coalesce(height_px,0)<160 then reason:='Image is too small for a usable portrait.';
      end if;
      update public.hl_player_headshots set
        status=case when reason is null then 'needs_review' else 'blocked' end,
        wikidata_id=candidate->>'wikidata_id',commons_file=candidate->>'commons_file',
        source_url=case when source ~ '^https://commons[.]wikimedia[.]org/wiki/File:' then source end,
        original_url=case when original ~ '^https://upload[.]wikimedia[.]org/wikipedia/commons/' then original end,
        thumbnail_url=case when thumb ~ '^https://(upload|thumb)[.]wikimedia[.]org/wikipedia/commons/' then thumb end,
        author=author_text,license_name=license_name,
        license_url=case when license ~ '^https://creativecommons[.]org/(licenses/(by|by-sa)/(2[.]0|2[.]5|3[.]0|4[.]0)/|publicdomain/zero/1[.]0/)$' then license end,
        image_width=case when width_px>0 then width_px end,image_height=case when height_px>0 then height_px end,
        identity_evidence=jsonb_build_object('method','exact English label/alias and DOB; football occupation; Wikidata P18','name',candidate->>'name','birth_date',candidate->>'birth_date','commons_pageid',page->'pageid','artist_raw',meta->'Artist'->>'value','license_raw',meta->'LicenseUrl'->>'value','restrictions',restrictions),
        checked_at=now(),review_notes=coalesce(reason,'Identity and basic licence matched; visually review the image, creator attribution and file page before approval.')
       where player_slug=candidate->>'slug' and status='missing' and checked_at is null;
      checked:=checked+1;
      if reason is null then review_count:=review_count+1;else blocked_count:=blocked_count+1;end if;
    end loop;
    idx:=idx+5;
    if idx<jsonb_array_length(candidates) then perform pg_sleep(0.4);end if;
  end loop;
  return jsonb_build_object('checked',checked,'needs_review',review_count,'missing',missing_count,'blocked',blocked_count);
end;
$fn$;
revoke all on function hl_import.decode_wiki_file(text),hl_import.import_headshot_batch(integer) from public,anon,authenticated,service_role;
comment on function hl_import.import_headshot_batch(integer) is 'Admin-run serial Wikimedia importer, bounded batches, no automated approvals or public writes. Never changes gameplay stats.';
