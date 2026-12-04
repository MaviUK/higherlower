CREATE OR REPLACE FUNCTION public.hl_game_metrics()
 RETURNS TABLE(slug text, name text, metric text, value numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
select p.slug,p.name,m.metric,m.value
from public.players p cross join lateral (values
 ('goals',p.goals::numeric),('appearances',p.appearances::numeric),('assists',p.assists::numeric),('minutes',p.minutes::numeric),
 ('yellow_cards',p.yellow_cards::numeric),('red_cards',p.red_cards::numeric),('wins',p.wins::numeric),
 ('draws',p.draws::numeric),('losses',p.losses::numeric),
 ('international_caps',p.international_caps::numeric),('international_goals',p.international_goals::numeric),
 ('height_cm',p.height_cm::numeric),('weight_kg',round(p.weight_kg,1)),
 ('win_percentage',case when p.wins<=p.appearances then round(p.wins::numeric*100/nullif(p.appearances,0),1) end),
 ('goals_per_appearance',round(p.goals::numeric/nullif(p.appearances,0),2)),
 ('assists_per_appearance',round(p.assists::numeric/nullif(p.appearances,0),2)),
 ('minutes_per_appearance',round(p.minutes::numeric/nullif(p.appearances,0),1))
) m(metric,value)
where p.slug ~ '^pl-[0-9]+$' and p.data_status in ('draft','pilot','verified')
  and p.first_season=2006 and p.last_season=2025 and m.value is not null;
$function$
;
