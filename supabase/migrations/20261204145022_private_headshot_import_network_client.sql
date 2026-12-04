-- Administrative-only Wikimedia importer network client. Never exposed to game visitors.
create schema if not exists hl_import;
revoke all on schema hl_import from public,anon,authenticated,service_role;
create extension if not exists http with schema hl_import;
revoke all on all functions in schema hl_import from public,anon,authenticated,service_role;
revoke all on all tables in schema hl_import from public,anon,authenticated,service_role;
