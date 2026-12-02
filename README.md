# HigherLower — Football Edition

A mobile-first, unofficial Premier League higher/lower quiz. Pick whether the challenger has a higher or lower value than the known player. Each correct answer adds one point; a wrong answer ends the run.

## Run locally

Serve this directory as a static site, for example `python3 -m http.server 8000`, then open http://localhost:8000. No npm install or build is required. Run the game engine tests with `npm test` (Node 18+).

The browser reads the dedicated HigherLower Supabase project's public `players` catalogue using a publishable key. The key is intentionally public; RLS and explicit read-only grants prevent visitors from modifying the table. No service-role key belongs in the website or Git repository.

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

`scripts/import_players.py` reproduces the aggregation from a lawfully obtained CSV; it writes draft-only SQL to stdout and never publishes players. The raw source and generated SQL are deliberately not committed. Public reuse rights for the third-party source have not been established. Before publishing, confirm permissions, independently reconcile statistics and resolve overlaps with the existing 15 pilot records. The pilot remains public in the meantime. Wins, draws, losses, caps, height and weight still require a suitable source.


## Roadmap

1. Agree a reproducible top-300 selection rule (proposed: appearances during the period, with deterministic tie-breaks), obtain an appropriately reusable source, reconcile records and populate all supported fields.
2. Add player metadata and licensed photos where available.
3. Introduce server-generated rounds and server-validated score submission with a shared leaderboard, daily challenges and abuse controls. The current browser-based score is a local personal best, not a trustworthy global ranking.
4. Deploy and run end-to-end browser tests against the live API and site.
