#!/usr/bin/env python3
"""Reconcile outcome totals against season appearances for the draft catalogue.

Use lawfully obtained CSV files from a consistent snapshot.
python3 scripts/import_outcomes.py player_seasons.csv appearances_lean.csv matches.csv > outcomes.sql
Review diagnostics on stderr before applying SQL to Supabase. No automatic publication.
"""
import argparse
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from import_players import aggregate, quote

START, END = 2006, 2025

def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)

def blob(path):
    raw = path.read_bytes()
    return hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()

def reconcile(season_path, appearance_path, match_path):
    players = {p["id"]: p for p in aggregate(season_path.read_text(encoding="utf-8-sig"))}
    expected = defaultdict(Counter)
    for row in rows(season_path):
        year = int(row["season"][:4])
        pid = int(row["player_id"])
        if START <= year <= END and pid in players:
            expected[pid][(year, row["club"])] += int(row["appearances"])
    games = {}
    coverage = Counter()
    for row in rows(match_path):
        year = int(row["season"][:4])
        if not START <= year <= END:
            continue
        h, a = int(row["home_goals"]), int(row["away_goals"])
        result = "H" if h > a else "A" if a > h else "D"
        mid = row["match_id"]
        if mid in games or result != row["result"]:
            raise ValueError(f"Invalid match: {mid}")
        games[mid] = (year, row["home"], row["away"], result)
        coverage[year] += 1
    if coverage != Counter({y: 380 for y in range(START, END + 1)}):
        raise ValueError("Incomplete match coverage")
    seen = set()
    duplicates = set()
    actual = defaultdict(Counter)
    outcomes = defaultdict(Counter)
    for row in rows(appearance_path):
        mid = row["match_id"]
        pid = int(row["player_id"])
        if mid not in games or pid not in players:
            continue
        key = (pid, mid)
        if key in seen:
            duplicates.add(pid)
            continue
        seen.add(key)
        y, h, a, result = games[mid]
        side = row["side"]
        if side not in ("H", "A"):
            raise ValueError(f"Invalid side: {side}")
        actual[pid][(y, h if side == "H" else a)] += 1
        outcomes[pid]["draws" if result == "D" else "wins" if result == side else "losses"] += 1
    good, discrepancies = [], []
    for pid, p in players.items():
        total = p["totals"]["appearances"]
        actual_count = sum(outcomes[pid].values())
        different = [
            {"year": k[0], "club": k[1], "season_apps": expected[pid][k], "match_apps": actual[pid][k]}
            for k in sorted(expected[pid].keys() | actual[pid].keys())
            if expected[pid][k] != actual[pid][k]
        ]
        if pid in duplicates or total != actual_count or different or sum(expected[pid].values()) != total:
            discrepancies.append({"slug": f"pl-{pid}", "name": p["name"], "season_apps": total,
                                  "match_apps": actual_count, "differences": different,
                                  "duplicate": pid in duplicates})
            continue
        good.append((f"pl-{pid}", total, outcomes[pid]["wins"], outcomes[pid]["draws"], outcomes[pid]["losses"]))
    return good, discrepancies

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ("seasons", "appearances", "matches"):
        ap.add_argument(name, type=Path)
    args = ap.parse_args()
    good, bad = reconcile(args.seasons, args.appearances, args.matches)
    print(json.dumps({"reconciled": len(good), "unresolved": bad}, indent=2), file=sys.stderr)
    if not good:
        raise ValueError("No reconciled records")
    note = quote(" W/D/L from individual appearances joined to final scores; match and player-club-season appearance totals agree across the full window. Source blobs: "
                 + blob(args.appearances) + " (appearances), " + blob(args.matches) + " (matches).")
    values = ",\n".join("(" + ",".join([quote(row[0])] + [str(v) for v in row[1:]]) + ")" for row in good)
    print("with computed(slug,appearances,wins,draws,losses) as (values\n" + values
          + "), updated as (update public.players p set wins=c.wins,draws=c.draws,losses=c.losses,"
          + f"source_notes=case when position({note} in p.source_notes)>0 then p.source_notes else p.source_notes||{note} end,"
          + "updated_at=now() from computed c where p.slug=c.slug and p.data_status='draft' "
          + "and p.appearances=c.appearances returning p.slug) select count(*) as updated from updated;")

if __name__ == "__main__":
    main()
