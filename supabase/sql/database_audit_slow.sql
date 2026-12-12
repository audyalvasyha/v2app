-- Jalankan terpisah dari database_audit.sql.
-- Butuh extension pg_stat_statements. Kalau muncul error
-- "relation pg_stat_statements does not exist", lewati file ini.

select
  round(total_exec_time::numeric, 1) as total_ms,
  calls as jumlah,
  round(mean_exec_time::numeric, 1) as rata_ms,
  rows as baris,
  left(regexp_replace(query, '\s+', ' ', 'g'), 180) as query
from pg_stat_statements
where dbid = (select oid from pg_database where datname = current_database())
order by total_exec_time desc
limit 20;
