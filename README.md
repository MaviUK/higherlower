# HigherLower — Football Edition

A mobile-first, unofficial Premier League higher/lower quiz. Pick whether the challenger has a higher or lower value than the known player. Each correct answer adds one point; a wrong answer ends the run.

## Run locally

Serve this directory as a static site, for example `python3 -m http.server 8000`, then open http://localhost:8000. No npm install or build is required. Run the game engine tests with `npm test` (Node 18+).

The browser calls the dedicated HigherLower Supabase project's quiz Edge Function using a publishable key. The key is intentionally public; RLS and explicit grants prevent visitors from accessing private draft catalogue rows or modifying scores. No service-role key belongs in the website or Git repository.

## Deployment

[Import the existing repository into Netlify](https://app.netlify.com/start), choose GitHub and select `MaviUK/higherlower`. The checked-in `netlify.toml` configures the following automatically:
- Branch: main (select in Netlify)
- Build command: `npm test && mkdir -p dist && cp index.html game.js dist/`
- Publish directory: `dist`
- Node: 22
- Environment variables: none required for this pilot

Only the frontend files are published. Builds must pass the game engine tests before deployment. The pilot is marked noindex while its data is being validated. Remove the noindex header when the production launch is approved.

The initial production deployment is ready at https://cheery-basbousa-f94165.netlify.app (temporary Netlify name). The live browser interaction still needs to be checked.

## Data scope

The initial snapshot uses the 2006/07 to 2025/26 Premier League seasons, not entire careers or other club competitions. For a player whose career began before 2006/07, only the specified period counts. The pilot consists of 15 selected players, not the final top 300; goals, appearances, assists and minutes are populated. Source-specific definitions can differ and all pilot values require independent reconciliation before a competitive launch.

Pilot sources:
- [StatMuse period-specific goals, appearances, assists and minutes](https://www.statmuse.com/fc/ask/players-with-the-most-goals-in-the-premier-league-since-2007)
- [Official Premier League Hazard career numbers](https://www.premierleague.com/en/events/hall-of-fame/nominees/eden-hazard)
- [Official statistics coverage and definitions](https://www.premierleague.com/en/stats/clarification)

The remaining columns support yellow and red cards, wins/draws/losses, clean sheets, senior international caps, height in centimetres and weight in kilograms. Unknown values are NULL, not zero. Biography metrics need a separately dated authoritative source. A category appears only when at least two players have different recorded values; ties are skipped. Player images and club badges are not included pending appropriate usage rights.

The database migration in supabase/migrations mirrors the applied migration. The starter records are in the connected database, not a bulk third-party dataset committed to the repository.

### Draft top-300 import (2 December 2026)

A separate draft cohort of 300 players has been inserted into Supabase, using 11,023 player-club-season rows across 20 seasons from the PL-History-Dashboard project (source blob `9466c62de5e95e9eac6ca81f88d7ef82aa921ef6`). Ranking is by appearances within the period, then minutes played, then source player ID. Every candidate has appearances, goals, assists, minutes, yellow cards, red cards and clean sheets. The imported rows use stable `pl-<source-id>` slugs and are invisible to public API callers. There were no duplicate player-season-club keys or missing fields in the selected source rows. This is structural validation, not an independent accuracy audit.

`scripts/import_players.py` reproduces the aggregation from a lawfully obtained CSV; it writes draft-only SQL to stdout and never publishes players. The raw source and generated SQL are deliberately not committed. Public reuse rights for the third-party source have not been established. Before publishing, confirm permissions, independently reconcile statistics and resolve overlaps with the existing 15 pilot records. The original pilot rows remain public, but the provisional test game now serves individual questions from the 300-candidate cohort; full public reuse clearance remains outstanding. Wins, draws, losses, caps, height and weight still require a suitable source.



### Match outcome reconciliation (2 December 2026)

Joined 212,240 appearance rows to 7,600 final scores (380 matches in each season from 2006/07 to 2025/26). The 300 candidate players accounted for 77,763 appearance rows, with no duplicate player-match keys. For 285 of 300 players, the individual match appearances and season totals agree both in total and for every club-season; their wins, draws and losses have been written to the private draft records. The remaining 15 have one extra match appearance each in 2008/09 or 2009/10. Their W/D/L remains NULL and the specific discrepancies are recorded in source_notes. No statistics were adjusted to force agreement. The source itself notes some differences between season-stat appearances and match line-ups; these require independent review. This reconciliation is internal source consistency, not an independent accuracy or reuse-rights audit.

Source snapshots: appearances_lean.csv blob `4ed78b77caee5fc00a89353f620d2c3cf4c906be`; matches.csv blob `eb8c443fb477e11cceed2bdf15143a995b9718c4`. The draft-only `scripts/import_outcomes.py` reproduces the calculation from the CSVs. It outputs reviewed SQL and discrepancy diagnostics without changing the database itself. The Python reproduction has not yet been executed against the entire source; the completed database import used the same join and reconciliation in JavaScript.

## Approved question categories

Do not use player age, date of birth or number of clubs as higher/lower questions. Dates of birth and club history may remain reference metadata. The approved performance ratios are wins divided by appearances (percentage, one decimal place), goals per appearance (two decimals), assists per appearance (two decimals) and minutes per appearance (one decimal). Compare the displayed rounded values and skip ties. Missing numerator values or a zero/missing appearance count exclude that ratio for the player. Senior international goals are also supported when populated. There are 18 supported categories in total, with modes enabled only when sufficient comparable published records exist.

## Public leaderboard

The ranked mixed-statistics pilot uses Supabase Edge Functions and server-owned rounds. Guests choose a unique case-insensitive nickname and a randomly generated 256-bit browser token. Only its SHA-256 hash is stored on the server. The nickname is tied to that browser; clearing local storage loses access to it. No passwords, emails or accounts are needed. The public board shows the 100 highest positive personal bests, ordered by score then earliest achievement. Starting again preserves the best. Every correct answer is validated and persisted atomically, wrong answers end the run, and retries are idempotent. Single-category games remain unranked practice. Ranked runs use only the existing 15-player pilot catalogue; later verified dataset versions should have separate rankings. This is casual competition, not bot-proof: publicly accessible football statistics can still be looked up and device identities can be recreated. No raw score submission endpoint or guest table access is provided. Names are rendered as text and direct client access to private score functions is revoked. Future improvements include moderation, stronger rate limiting and account recovery.

## Editorial matchday design

The interface uses a cream, black and red Swiss-inspired editorial layout, oversized condensed typography and sharp modular player cards. On wide screens the game and public leaderboard appear side by side; on narrow screens the game remains first and rankings follow. Correct and incorrect answers have distinct visual states and readable feedback; a network failure is not treated as an incorrect guess. The result animation respects reduced-motion preferences. Existing ranked-play endpoints, guest identities, practice modes and scoring rules are unchanged.

## Daily challenge

A separate 10-question mixed-statistics streak challenge uses an immutable shared deck generated on first play of each Europe/London calendar date. Each existing guest nickname has one resumable attempt per day; the first wrong answer ends it, or it ends at 10 correct. The leaderboard is separate from all-time records. Old attempts are retained, and daily scores reset by UK date, including British Summer Time. Guest token identity is browser-local, so multiple identities and looking up public answers remain possible. Database tests verified identical decks, retry safety, one attempt, isolation from all-time, and UK midnight boundaries.

## Leaderboard periods

Weekly and monthly boards use the highest ranked mixed-statistics streak reached in each UK calendar period, independently of the all-time record. Weeks begin Monday and months begin on the first; resets use Europe/London. Daily challenge scores remain separate. Period scores are recorded by an atomic database trigger on each validated correct ranked answer, including streaks below the all-time best. Existing all-time achievements are recoverable by their achievement date, but historical non-record runs cannot be reconstructed; there were no scored profiles at rollout.

## Trophy cabinet

Eight permanent achievements are awarded by the database when competitive answers are validated. The first six use the highest competitive streak (including the daily challenge); Perfect Day requires a complete 10/10 daily challenge; Regular requires at least one validated answer on seven consecutive UK calendar days. Practice is excluded. The trophy cabinet uses the existing guest token to fetch server-owned awards, displays locked/unlocked badges, dates and progress, and announces newly earned badges without granting awards in the browser. Refreshing the page loads previously earned badges without replaying old announcements. Seven-day progress is capped at seven. The guest token is still browser-local.

## Challenge a friend

A player creates a seven-day, 10-question private challenge using the existing nickname and guest token. The shareable UUID link contains no ownership token. A friend joins the second slot, with the same immutable question deck and one resumable attempt per player. First wrong answer ends the run. Results are accessible to anyone with the invitation link; scores and the winner are only shown after both players finish. Equal scores draw. Challenges do not change ranked scores, daily records or achievements. Creating challenges is limited to five per nickname in 24 hours; creation retries reuse the request ID. The browser can copy the link or open its native sharing sheet where supported. Returning to a saved challenge link permits resuming an existing attempt on the same device. Results are refreshed manually.

## Shareable scorecards

Completed ranked and daily runs, unlocked achievement collections and completed friend matches can be shared as a branded 1080×1080 PNG generated locally by the browser. Share text and the game link are available through Copy text or the device's native sharing sheet; PNG saving remains available if file sharing is unsupported. Friend result cards include the invitation URL only after both players finish; other cards use a clean game URL. No guest ownership tokens, private answers or provisional opponent scores are included. These are social images, not independently verifiable signed score certificates. Sharing and saving are explicitly initiated by the player.

## Expanded provisional quiz and rotation

Clean sheets are retained as source data but excluded from all gameplay categories, because they are not a meaningful universal comparison across positions. The 300-player catalogue now offers 13 available categories.

The quiz now uses the 300 distinct imported top-300 candidate players for server-generated questions, rather than the original 15 pilot rows. This is a provisional testing edition; independent accuracy checks and public reuse clearance remain outstanding. Draft records remain unavailable to direct public catalogue queries. The game API supplies catalogue counts, available categories and individual questions (practice includes the answer because its score is local). Ranked rounds retain the 600 most recent pair keys across games, practice retains its own recent history on the device, and both prioritize unseen or least-recently-seen challengers, then less-recent pairs and categories. Daily and friend decks use the same rotation within each newly generated deck. Previously generated decks and scores are preserved. Null and tied statistics are excluded. A 30-round database test produced 31 distinct players with no repeated challenger. The browser no longer downloads the 15-player catalogue.

## Public player profiles

Leaderboard nicknames open a public profile showing all-time, current weekly and monthly bests and today's daily result. Players can opt in to publishing achievements, their current playing streak, aggregate completed friend-match results, and up to 30 completed daily results using the trophy cabinet setting. Detailed activity is private by default, including for existing nicknames. The profile API deliberately excludes guest ownership tokens, internal IDs, private invitations, opponent identities and unfinished friend scores. Copy profile link creates a URL containing the nickname only.

## Pre-launch data audit

See [the 4 December 2026 catalogue and source audit](docs/prelaunch-data-audit.md). Eight players and 38 fields were spot-checked against external totals; differences in source definitions require reconciliation. No public reuse permission has been established, and the provisional catalogue remains unverified. No production data or scores were changed.

## Profile recovery and request limits

Registered players can generate a private, random 256-bit, single-use recovery code in the trophy cabinet's Profile recovery dialog. Paste it into Restore existing profile on a fresh device. The server stores only SHA-256 hashes, binds a separate device credential to the existing guest identity, and keeps scores, achievements, daily attempts and friend records unchanged. Lost-response retries on the same device are idempotent; the browser saves a pending device credential and code digest before redemption. Generating a new code invalidates the previous unused code; cancellation invalidates unused codes, not already-restored devices. Anyone who obtains a valid unused code can access the profile: keep it private. No email recovery or remote device sign-out is implemented. Practice bests remain local.

All registered-guest competitive API actions now resolve the owner identity and enforce shared fixed-minute request budgets: 12 starts, 90 answers and 120 profile/recovery-management requests per minute across the original and restored devices. Requests exceeding a budget receive HTTP 429 and a retry interval. Anonymous catalogue/practice/leaderboard requests, new profile creation and redemption attempts are not covered by these per-guest budgets; this is not comprehensive bot or denial-of-service protection.

## Roadmap

1. Agree a reproducible top-300 selection rule (proposed: appearances during the period, with deterministic tie-breaks), obtain an appropriately reusable source, reconcile records and populate all supported fields.
2. Add player metadata and licensed photos where available.
3. Introduce server-generated rounds and server-validated score submission with a shared leaderboard, daily challenges and abuse controls. Ranked pilot leaderboard implemented; practice scores stay local. Daily challenge implemented; stronger abuse controls remain future work.
4. Deploy and run end-to-end browser tests against the live API and site.

## Provisional player photographs

`portraits.json` is the explicitly released subset of the private portrait review queue. The expanded set contains 300 metadata-checked Commons candidates (the original 243 plus 57 replacement candidates) with source, title, creator and licence links; individual visual review is pending. In the game, attribution for the displayed images is available in the collapsed Photo credits section below the controls, outside the player cards. The original flagged alternatives remain private in the review history; replacement records meet the metadata gate. Missing personality-rights warnings do not establish full non-copyright rights clearance. Photos are displayed unaltered apart from resizing; images load from Wikimedia with no referrer. Any failed or absent image falls back to initials. No image is marked approved merely by publication in this test edition. To withdraw a photo, remove its manifest record and redeploy. The photo catalogue contains no user data. The existing statistics reuse/verification hold and noindex header remain in place.

## Game-first mobile layout

The catalogue loads without starting a question. Select Play practice to start the clock, or open a competitive attempt below the game. New matchups focus the game and scroll it into view on narrow screens. Mobile portrait layouts keep the current score in the sticky header. The existing 15-second limit, correct-answer scoring and competitive server deadlines are unchanged.

## Portrait reliability

The quiz reuses up to 24 recently requested portrait images in memory, including shared in-flight requests. Tracking-only URL parameters are dropped, and failed Commons thumbnail requests can retry on the alternate Commons thumbnail host at the same size; the full-size original is never requested as a retry. Each attempt times out after 4.5 seconds, without delaying the round or changing any scores. Failed requests can be tried again in a later round. Both cards use the same neutral photo frame and retain the whole original photograph rather than assuming a face crop. Photo credits and initials fallback remain available. The 300 images are still provisional and have not undergone individual visual or rights review.

## Automatic next question

After a confirmed correct answer, practice, ranked, daily and friend modes show the revealed value for two seconds, then open the next question through the existing round endpoint. Players may press Next player immediately or disable Auto next (2s); the preference is saved on that browser. Restarting, switching modes, leaving the page or hiding the tab cancels any pending automatic progression. If the game is offscreen or a dialog is open when the pause ends, use Next player manually. A failed request still requires a manual retry. Already-started competitive questions continue to use their existing server-owned deadline, even when the page is backgrounded. Scoring, the 15-second answer window, and end-of-run rules are unchanged.

## Streak celebrations

Correct answers reaching 5 (On Fire), 10 (Clinical), 25 (World Class), 50 (Legend) or 100 (Centurion) in a single run highlight the streak number and add a compact celebration to the existing result message. Every mode celebrates its attainable thresholds, including the final 10/10 daily or friend result. The celebration is repeatable in a new run, distinct from permanent server-owned achievement unlocks. No extra points, timer delays, sounds or overlays are added. Reduced-motion preferences disable the celebration animation, but retain its visible text. Failed answers, resumed scores and duplicate responses do not trigger milestones.

## Personal gameplay statistics

The private Your Statistics panel filters practice, all competitive games, ranked, daily or friend challenges. It shows attempted questions, correct answers, timeouts and accuracy by category (correct divided by all resolved answers, including timeouts). Strongest/weakest categories are compared only after at least five recorded answers per qualifying category, with tied percentages retained and no arbitrary winner when all are equal. Practice uses local device storage and does not count toward competitive statistics. Competitive answers are aggregated transactionally by private database triggers that inspect the exact resolved round, including wrong answers and timeouts; idempotent retries and unopened questions do not count. Counts are retrieved only through the authenticated guest-owner endpoint, so recovered devices see the same records. No public leaderboard or public profile includes these counts. Tracking starts on 24 December 2026; earlier category-level answers were not fully retained and are not reconstructed. Scoring, badges, round deadlines and game rotation are unchanged. The existing profile request budget also covers private stats reads.

## Matchday arcade redesign

The game uses a dark stadium-inspired lobby and match arena, a persistent streak HUD, centered player portraits, high-contrast answer buttons, a large countdown and outcome-specific arena feedback. The intro collapses during a run to keep the matchup above the fold. Ranked, daily, friend, leaderboard, achievement, recovery, photo attribution and personal-stat functionality remains unchanged; shared scorecards use the matching palette. The provisional data and image clearance status are unchanged.
