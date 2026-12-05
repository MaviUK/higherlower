-- Reject known non-portraits and restore the originally flagged record without losing provenance.
with candidates as (
 select h.player_slug, h.commons_file rejected_file, h.source_url rejected_source,
   jsonb_populate_record(null::public.hl_player_headshots,h.identity_evidence->'previous_candidate') old
 from public.hl_player_headshots h
 where h.player_slug in ('pl-85971','pl-78830','pl-122798')
   and h.status='needs_review' and h.identity_evidence?'previous_candidate'
   and h.commons_file ~* '(mural|Robertson & Clucas)'
)
update public.hl_player_headshots h set status='blocked',
 commons_file=(c.old).commons_file,source_url=(c.old).source_url,original_url=(c.old).original_url,
 thumbnail_url=(c.old).thumbnail_url,author=(c.old).author,license_name=(c.old).license_name,license_url=(c.old).license_url,
 image_width=(c.old).image_width,image_height=(c.old).image_height,review_notes=(c.old).review_notes,
 identity_evidence=(c.old).identity_evidence||jsonb_build_object('rejected_alternatives',jsonb_build_array(jsonb_build_object('file',c.rejected_file,'source',c.rejected_source,'reason','Non-portrait artwork or ambiguous multiple-subject title'))),
 checked_at=now()
from candidates c where h.player_slug=c.player_slug;
CREATE OR REPLACE FUNCTION hl_import.find_alternative_portrait(p_qid text, p_category text, p_label text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 h public.hl_player_headshots%rowtype;
 status_code integer; body text; result jsonb; candidate jsonb; info jsonb;
 artist text; raw_license text; licence text; lname text; source text; original text; thumb text;
 title text; w integer; ht integer; raw_artist text; search_term text;
begin
 if p_qid is null or p_qid !~ '^Q[0-9]+$' or p_category is null or p_label is null or length(p_category)>150 or length(p_label)>100 or p_category ~ '["|<>]' or p_label ~ '["|<>]' then return jsonb_build_object('error','invalid_input');end if;
 if not pg_try_advisory_xact_lock(83117021) then return jsonb_build_object('error','import_busy');end if;
 select * into h from public.hl_player_headshots where wikidata_id=p_qid and status='blocked' for update;
 if not found then return jsonb_build_object('qid',p_qid,'status','not_blocked');end if;
 perform hl_import.http_set_curlopt('CURLOPT_USERAGENT','HigherLowerPortraits/1.0 (https://github.com/MaviUK/higherlower)');
 perform hl_import.http_set_curlopt('CURLOPT_TIMEOUT_MS','9000');
 search_term:='incategory:"'||p_category||'" intitle:"'||p_label||'" filetype:bitmap';
 select r.status,r.content into status_code,body from hl_import.http_get('https://commons.wikimedia.org/w/api.php',jsonb_build_object('action','query','format','json','formatversion','2','generator','search','gsrnamespace','6','gsrlimit','24','gsrsearch',search_term,'prop','imageinfo','iiprop','url|size|mime|extmetadata','iiurlwidth','320','iiextmetadatalanguage','en','iiextmetadatafilter','Artist|LicenseShortName|LicenseUrl|Restrictions','maxlag','5')) r;
 if status_code<>200 then return jsonb_build_object('qid',p_qid,'error','commons_http','status',status_code);end if;
 result:=body::jsonb;
 if result?'error' then return jsonb_build_object('qid',p_qid,'error','commons_api');end if;
 for candidate in
   select p from jsonb_array_elements(coalesce(result#>'{query,pages}','[]')) p
   where p->>'title' is distinct from h.commons_file
     and strpos(lower(p->>'title'),lower(p_label))>0
     and p->>'title' !~* '(mural|graffiti|sculpture|statue|illustration|drawing|painting|caricature|poster|sticker|figurine|cardboard|wall art|waxwork|autograph card|trading card|collage|montage|mosaic|logo|banner|tifo|kit launch graphic)'
     and p->>'title' !~* ' (and|with|versus|against|y|et|und|&) [[:alpha:]]'
     and not exists(select 1 from jsonb_array_elements(coalesce(h.identity_evidence->'rejected_alternatives','[]')) rej where rej->>'file'=p->>'title')
   order by
     (p->>'title' ~* '(crop|headshot|portrait)') desc,
     (coalesce((p#>>'{imageinfo,0,height}')::numeric,0)>=coalesce((p#>>'{imageinfo,0,width}')::numeric,0)) desc,
     (lower(p->>'title') like lower('File:'||p_label)||'%') desc,
     coalesce((p->>'index')::int,999)
 loop
   info:=candidate->'imageinfo'->0;
   title:=candidate->>'title';
   if info is null or coalesce(info->>'mime','') not in ('image/jpeg','image/png','image/webp') then continue;end if;
   raw_artist:=info#>>'{extmetadata,Artist,value}';
   artist:=nullif(btrim(regexp_replace(coalesce(raw_artist,''),'<[^>]*>','','g')),'');
   raw_license:=info#>>'{extmetadata,LicenseUrl,value}';
   licence:=rtrim(regexp_replace(regexp_replace(coalesce(raw_license,''),'^http:','https:'),'/deed[.][a-z-]+/?$',''),'/')||'/';
   lname:=nullif(btrim(info#>>'{extmetadata,LicenseShortName,value}'),'');
   if nullif(btrim(info#>>'{extmetadata,Restrictions,value}'),'') is not null or artist is null or lower(artist) in ('unknown','unknown author','anonymous') or lname is null or licence !~ '^https://creativecommons[.]org/(licenses/(by|by-sa)/(1[.]0|2[.]0|2[.]5|3[.]0|4[.]0)/|licenses/by-sa/3[.]0/at/|publicdomain/zero/1[.]0/)$' then continue;end if;
   source:=info->>'descriptionurl';original:=info->>'url';thumb:=info->>'thumburl';
   w:=(info->>'width')::int;ht:=(info->>'height')::int;
   if thumb is null and greatest(w,ht)<=640 then thumb:=original;end if;
   if coalesce(w,0)<160 or coalesce(ht,0)<160 or w::numeric>ht*1.5 or coalesce(source,'') !~ '^https://commons[.]wikimedia[.]org/wiki/File:' or coalesce(original,'') !~ '^https://upload[.]wikimedia[.]org/wikipedia/commons/' or coalesce(thumb,'') !~ '^https://(upload|thumb)[.]wikimedia[.]org/wikipedia/commons/' then continue;end if;
   if exists(select 1 from public.hl_player_headshots p where p.player_slug<>h.player_slug and (p.commons_file=title or p.original_url=original)) then continue;end if;
   update public.hl_player_headshots set status='needs_review',commons_file=title,source_url=source,original_url=original,thumbnail_url=thumb,author=artist,license_name=lname,license_url=licence,image_width=w,image_height=ht,checked_at=now(),
    identity_evidence=jsonb_build_object('method','Wikidata-matched player and Commons category; name in file title; visual review pending','wikidata_id',p_qid,'commons_category',p_category,'name',p_label,'commons_pageid',candidate->'pageid','artist_raw',raw_artist,'license_raw',raw_license,'restrictions',null,'previous_candidate',to_jsonb(h)),
    review_notes='Alternative Commons candidate with matching player category, filename and standard licence metadata. Verify image, attribution and non-copyright rights before approval.'
   where player_slug=h.player_slug and status='blocked';
   return jsonb_build_object('qid',p_qid,'status','needs_review','title',title,'license',lname);
 end loop;
 return jsonb_build_object('qid',p_qid,'status','no_eligible_alternative');
exception when others then
 return jsonb_build_object('qid',p_qid,'error','alternative_search_failed','sqlstate',SQLSTATE);
end;
$function$
;
revoke all on function hl_import.find_alternative_portrait(text,text,text) from public,anon,authenticated,service_role;