# Full Premier League career totals — verification review (24 December 2026)

## Agreed scope

Keep the existing 300-player selection (ranked by appearances during 2006/07–2025/26), but compare each player's **entire Premier League playing career**. Count only appearances in the Premier League, never other domestic divisions, cup matches, European competitions or international games. Player identity is the existing stable PL ID, not a name alone. The first candidate snapshot is through the final completed 2025/26 season, on 24 May 2026; 2026/27 is **not included** and needs a verified incremental update before release. International caps/goals and height/weight are separately scoped profile metrics, not Premier League statistics.

## Private stage

Supabase table `hl_import.career_stat_review` contains 300 rows for the candidate snapshot. It stores the existing period values, separate aggregate season and individual match result values, discrepancy fields, pinned source blobs, and external evidence. All rows are deliberately pending, not independently verified. RLS is enabled and PUBLIC, anon, authenticated and service_role have no grants on the table. No live gameplay, published player totals or leaderboard data have changed. Keep candidate data out of public builds until reviewed.

Inputs from the same PL-History-Dashboard repository:
- `data/player_seasons.csv` blob 9466c62de5e95e9eac6ca81f88d7ef82aa921ef6 (18,662 rows).
- `data/appearances_lean.csv` blob 4ed78b77caee5fc00a89353f620d2c3cf4c906be (355,716 rows).
- `data/matches.csv` blob eb8c443fb477e11cceed2bdf15143a995b9718c4 (13,166 matches).

The season sums cover 3,346 selected player-club-season rows; 85,321 selected player-match records joined to final results (no duplicate player-match keys or missing match results). Match wins, draws and losses are counted according to the final result of the player's team in a match they appeared in, not whether they were on the pitch for the decisive goal. All 300 W+D+L sums equal their match appearance count. The season-source totals from 2006/07 onward also reproduce the existing six core live fields for all 300.

78 players have pre-2006/07 Premier League appearances. Comparison between season and match totals has:
- 15 players with differing appearance counts;
- 0 with different goals;
- 3 with different assists;
- 257 with different minutes (absolute difference at most 99);
- 4 with different yellow card totals;
- 2 with different red card totals.

260 players have at least one disagreement, of whom 24 have a disagreement other than minutes; 40 have no differences. Source agreement is internal consistency, not an independent accuracy audit. Neither total should automatically override the other. The Premier League began detailed minutes reporting in 2006/07; earlier minutes are reconstructed estimates and must be explicitly reviewed or excluded (see https://www.premierleague.com/en/news/62931/statistics-explained).

## External checks begun

84 players carry external evidence, including retirement records, independent career match records, and an external appearance list. 73 closed-career players were name-matched to the external 300-appearance list: 66 agreed with the season totals, 7 differed; the list itself contains proven errors. In 5 of these disagreements official PL evidence supports the match appearance total; for the other 2 it supports the season total. A name match alone is not sufficient proof; use player ID, career history and an aligned cutoff, particularly for active players. Evidence is kept as observations rather than a silent replacement. All 15 internal appearance-count discrepancies now have an external source supporting the match count. Glenn Whelan and Emmanuel Adebayor also have conflicting external sources that support the season count, so the discrepancies remain flagged; none of the 15 W/D/L totals have been promoted. No entire player profile is marked verified yet.

## Release gate

1. Reconcile the 15 appearance discrepancies using official player totals, then compare official/independent match outcomes to the individual match record; never force W+D+L to match by inventing a result.
2. Verify goals, assists, cards, wins/draws/losses and minutes for every player with documented source and cutoff. Record differing definitions (especially cards and minutes) and only approve metrics whose values can be established; otherwise exclude the metric from questions. Confirm each identity where a name is ambiguous.
3. Obtain a complete consistent 2026/27 refresh through the intended data cutoff, with no partial-season mixing. Repeat the structural tests. Confirm public reuse permissions for the selected data source; this remains outstanding.
4. Add per-metric review evidence, explicit data version and scope, and a game selection gate that only uses individually verified values. Test ranked, daily, friend, and practice separately. Old fixed decks and historical scores must remain unchanged; new scores should have a version or separate leaderboard so that corrected and former statistics are not mixed.
5. Release only after passing the above gates; label questions and catalogue with the career scope and as-of date.

The schema migration is captured alongside this document. Candidate values remain in the private database, not the repository.
