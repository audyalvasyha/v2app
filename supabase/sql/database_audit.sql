-- Audit database (hanya baca). Satu query, satu hasil, gampang disalin.
-- Supabase SQL Editor hanya menampilkan hasil statement TERAKHIR, jadi
-- semua bagian digabung di sini.

select bagian, nama, dipakai, ukuran, keterangan
from (
  -- Bagian 1: ukuran tabel dan berapa kali dibaca.
  select '1-tabel' as bagian,
         c.relname as nama,
         coalesce(s.idx_scan, 0)::text || ' lewat index / '
           || coalesce(s.seq_scan, 0)::text || ' scan penuh' as dipakai,
         pg_size_pretty(pg_total_relation_size(c.oid)) as ukuran,
         'baris ~' || coalesce(s.n_live_tup, 0)::text as keterangan
    from pg_class c
    left join pg_stat_user_tables s on s.relid = c.oid
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'm')

  union all

  -- Bagian 2: semua index, berapa kali dipakai, dan definisinya.
  select '2-index' as bagian,
         t.relname || ' -> ' || i.indexrelname as nama,
         i.idx_scan::text || 'x dipakai' as dipakai,
         pg_size_pretty(pg_relation_size(i.indexrelid)) as ukuran,
         pg_get_indexdef(i.indexrelid) as keterangan
    from pg_stat_user_indexes i
    join pg_class t on t.oid = i.relid
   where t.relnamespace = 'public'::regnamespace
) x
order by bagian, nama;
