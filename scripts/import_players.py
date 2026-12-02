#!/usr/bin/env python3
"""Prepare private draft player aggregates from a lawfully obtained season CSV.

Usage: python3 scripts/import_players.py player_seasons.csv --source-url URL > draft.sql
Review the output and rights before running in the HigherLower SQL editor.
Never commit the source CSV or generated SQL to the public repository.
"""
import argparse
import csv
import hashlib
import io
from collections import defaultdict
from pathlib import Path

FIELDS = ("appearances", "goals", "assists", "clean_sheets", "yellow_cards", "red_cards", "minutes")
START, END = 2006, 2025

def quote(value):
    return "'" + str(value).replace("'", "''") + "'"

def aggregate(data):
    players = {}
    seen = set()
    seasons = set()
    for row in csv.DictReader(io.StringIO(data)):
        year = int(row["season"][:4])
        if not START <= year <= END:
            continue
        seasons.add(year)
        player_id = int(row["player_id"])
        key = (year, player_id, row["club"])
        if key in seen:
            raise ValueError(f"Duplicate player-season-club: {key}")
        seen.add(key)
        if not row["player"].strip() or not row["club"].strip():
            raise ValueError(f"Missing player or club: {key}")
        p = players.setdefault(player_id, {
            "id": player_id, "name": "", "position": "", "nationality": "",
            "clubs": set(), "totals": dict.fromkeys(FIELDS, 0),
            "missing": set(), "season_apps": defaultdict(int),
        })
        p["name"] = row["player"]
        p["position"] = row["position"] or p["position"]
        p["nationality"] = row["nationality"] or p["nationality"]
        p["clubs"].add(row["club"])
        for field in FIELDS:
            raw = row[field].strip()
            if not raw:
                p["missing"].add(field)
                continue
            value = int(raw)
            if not 0 <= value <= (4000 if field == "minutes" else 50):
                raise ValueError(f"Invalid {field} for {key}: {value}")
            p["totals"][field] += value
            if field == "appearances":
                p["season_apps"][year] += value
    if seasons != set(range(START, END + 1)):
        raise ValueError("Incomplete 20-season coverage")
    if any(n > 40 for p in players.values() for n in p["season_apps"].values()):
        raise ValueError("Unusual appearance total; investigate transfers and duplicates")
    eligible = [p for p in players.values()
                if "appearances" not in p["missing"] and p["totals"]["appearances"] > 0]
    eligible.sort(key=lambda p: (-p["totals"]["appearances"],
                                 -p["totals"]["minutes"] if "minutes" not in p["missing"] else 0,
                                 p["id"]))
    if len(eligible) < 300:
        raise ValueError("Fewer than 300 eligible players")
    return eligible[:300]

def sql_for(players, source_url, blob):
    rows = []
    for rank, p in enumerate(players, 1):
        fields = [quote(f'pl-{p["id"]}'), quote(p["name"]),
                  quote(p["nationality"]) if p["nationality"] else "NULL",
                  quote(p["position"]) if p["position"] else "NULL",
                  "ARRAY[" + ",".join(quote(c) for c in sorted(p["clubs"])) + "]",
                  str(START), str(END)]
        fields += ["NULL" if f in p["missing"] else str(p["totals"][f]) for f in FIELDS]
        fields += [quote(source_url), quote(
            f"Private candidate; rank {rank} by appearances, then minutes, then source ID. "
            f"Aggregated player-club-season rows from 2006/07–2025/26, source blob {blob}. "
            "Not independently reconciled; public reuse rights not confirmed."
        ), "'draft'"]
        rows.append("(" + ",".join(fields) + ")")
    return ("insert into public.players (slug,name,nationality,position,clubs,first_season,last_season,"
            + ",".join(FIELDS) + ",source_url,source_notes,data_status) values\n"
            + ",\n".join(rows) + "\non conflict (slug) do nothing;\n")

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("csv_file", type=Path)
    ap.add_argument("--source-url", required=True)
    args = ap.parse_args()
    raw = args.csv_file.read_bytes()
    blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    print(sql_for(aggregate(raw.decode("utf-8-sig")), args.source_url, blob), end="")

if __name__ == "__main__":
    main()
