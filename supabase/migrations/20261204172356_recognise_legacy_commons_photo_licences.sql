-- Recognise existing CC0 deed links and the exact legacy CC licences in the catalogue.
alter table public.hl_player_headshots drop constraint hl_player_headshots_license_url_check;
alter table public.hl_player_headshots add constraint hl_player_headshots_license_url_check
check (license_url is null or license_url ~ '^https://creativecommons[.]org/(licenses/(by|by-sa)/(1[.]0|2[.]0|2[.]5|3[.]0|4[.]0)/|licenses/by-sa/3[.]0/at/|publicdomain/zero/1[.]0/)$');

update public.hl_player_headshots
set license_url=case
  when license_name='CC0' and identity_evidence->>'license_raw'='http://creativecommons.org/publicdomain/zero/1.0/deed.en' then 'https://creativecommons.org/publicdomain/zero/1.0/'
  when license_name='CC BY-SA 3.0 at' and identity_evidence->>'license_raw'='https://creativecommons.org/licenses/by-sa/3.0/at/deed.en' then 'https://creativecommons.org/licenses/by-sa/3.0/at/'
  when license_name='CC BY-SA 1.0' and identity_evidence->>'license_raw'='https://creativecommons.org/licenses/by-sa/1.0' then 'https://creativecommons.org/licenses/by-sa/1.0/'
  else license_url end
where status='blocked' and license_url is null;

-- Preserve the personality-rights flags. This only fixes metadata formatting,
-- not rights clearance. All images remain unpublished pending human review.
update public.hl_player_headshots
set status='needs_review',
    review_notes='Recognised exact legacy CC or CC0 licence. Review file page, attribution and visual suitability before approval.'
where status='blocked' and review_notes='Missing creator or unsupported licence; manual review needed.'
  and license_url is not null and nullif(btrim(author),'') is not null
  and lower(btrim(author)) not in ('unknown','unknown author','anonymous')
  and coalesce(identity_evidence->>'restrictions','')=''
  and image_width>=160 and image_height>=160 and source_url is not null and original_url is not null and thumbnail_url is not null
  and wikidata_id is not null;
