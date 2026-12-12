-- Perbaikan performa view public.ai_pre_arrival_eta.
--
-- Masalah: join SKR lama memakai LIKE '%DO%' di dalam agregat, sehingga
-- Postgres mencocokkan setiap task dengan setiap DO (2038 x ~3000 pola).
-- Query lewat batas 8 detik Supabase lalu gagal dengan
-- "canceling statement due to statement timeout" (57014).
--
-- Perbaikan: kedua sisi mengambil token DO (pola 3 huruf + 7 angka) lebih
-- dulu, lalu join dengan kunci yang sama. Hasilnya hash join, bukan
-- nested loop pola. Semua kolom dan urutannya tetap sama, jadi n8n dan
-- Tanya Midaa tidak perlu diubah.

create or replace view public.ai_pre_arrival_eta as
with depo as (
  select 1.668843::double precision as depo_lat,
         100.448300::double precision as depo_lng
),
skr_per_do as (
  select substring(upper(btrim(s.delivery_number)) from '[A-Z]{3}[0-9]{7}') as do_key,
         true as ada_skr,
         sum(coalesce(s.skr_sales_unit, 0::bigint)) as total_sales_unit,
         string_agg(distinct nullif(btrim(s.skr_base_unit), ''), ', ') as info_base_unit,
         string_agg(distinct nullif(btrim(s.pod_reason), ''), ', ') as alasan_skr,
         max(nullif(btrim(s.pod_date), '')) as pod_date
    from public.skr_detail s
   where s.delivery_number is not null
     and btrim(s.delivery_number) <> ''
     and substring(upper(btrim(s.delivery_number)) from '[A-Z]{3}[0-9]{7}') is not null
   group by 1
),
task_do as (
  -- Satu baris per DO di dalam array no_delivery task.
  select t.id,
         substring(upper(btrim(e)) from '[A-Z]{3}[0-9]{7}') as do_key
    from public.pre_arrival_tasks t
    cross join lateral unnest(t.no_delivery) as e
   where substring(upper(btrim(e)) from '[A-Z]{3}[0-9]{7}') is not null
),
skr_rekap_task as (
  select td.id,
         bool_or(sp.ada_skr) as ada_skr,
         string_agg(distinct sp.alasan_skr, ' | ')
           filter (where sp.alasan_skr is not null) as alasan_skr,
         string_agg(
           distinct concat_ws(', ',
             'DO ' || sp.do_key || ' tercatat SKR',
             'Alasan: ' || coalesce(sp.alasan_skr, 'tanpa keterangan alasan'),
             case
               when sp.total_sales_unit > 0 then 'Qty SKR: ' || sp.total_sales_unit::text
               when sp.info_base_unit is not null then 'Unit SKR: ' || sp.info_base_unit
               else null
             end,
             case
               when sp.pod_date is not null then 'Tgl POD: ' || sp.pod_date
               else null
             end),
           ' ; ')
           filter (where sp.ada_skr) as detail_skr
    from task_do td
    join skr_per_do sp on sp.do_key = td.do_key
   group by td.id
),
base as (
  select t.tanggal,
         t.freight_order,
         t.nopol,
         t.driver_name,
         t.customer_id,
         t.customer_name,
         t.no_delivery,
         nullif(replace(t.latitude::text, ',', '.'), '')::double precision as lat,
         nullif(replace(t.longitude::text, ',', '.'), '')::double precision as lng,
         t.status,
         coalesce(sr.ada_skr, false) as ada_skr,
         sr.alasan_skr,
         sr.detail_skr,
         (t.tanggal = (now() at time zone 'Asia/Jakarta')::date)
           or (t.tanggal >= ((now() at time zone 'Asia/Jakarta')::date - 2)
               and t.status = any (array['belum', 'wa_dibuka'])
               and not coalesce(sr.ada_skr, false))
           or (t.tanggal >= ((now() at time zone 'Asia/Jakarta')::date - 3)
               and t.status = any (array['menginap', 'kendala'])
               and not coalesce(sr.ada_skr, false)) as jadwal_aktif_hari_ini,
         case
           when coalesce(sr.ada_skr, false) and t.status = any (array['selesai', 'terkirim'])
             then 'Selesai dengan catatan SKR (' || coalesce(sr.alasan_skr, 'tercatat di SKR') || ')'
           when coalesce(sr.ada_skr, false)
             then 'Tercatat SKR (' || coalesce(sr.alasan_skr, 'lihat detail SKR') || ')'
           when t.status = 'belum' and t.tanggal < (now() at time zone 'Asia/Jakarta')::date
                and t.tanggal >= ((now() at time zone 'Asia/Jakarta')::date - 2)
             then 'Lanjutan pengiriman menginap dari jadwal sebelumnya (masih antrean jalan)'
           when t.status = 'wa_dibuka' and t.tanggal < (now() at time zone 'Asia/Jakarta')::date
                and t.tanggal >= ((now() at time zone 'Asia/Jakarta')::date - 2)
             then 'Lanjutan pengiriman menginap, driver sudah kontak WA toko (menuju lokasi)'
           when t.status = 'belum' then 'Belum dikerjakan driver'
           when t.status = 'wa_dibuka' then 'Driver sudah kontak WA toko (menuju lokasi)'
           when t.status = 'terkirim' then 'Bukti foto sudah diunggah, proses selesai'
           when t.status = 'selesai' then 'Selesai'
           when t.status = 'gagal' then 'Gagal / Batal kirim di toko'
           when t.status = 'dibatalkan' then 'Dibatalkan admin'
           when t.status = 'menginap' then 'Mobil menginap, pengantaran dilanjutkan'
           when t.status = 'kendala' then 'Armada sedang kendala di jalan'
           else t.status
         end as status_label,
         t.wa_opened_at,
         t.completed_at,
         t.failure_reason,
         row_number() over (partition by t.tanggal, t.nopol order by t.urutan, t.customer_id) as urutan_bongkar_mobil,
         first_value(
           case
             when ((t.status = any (array['selesai', 'terkirim', 'wa_dibuka'])) or coalesce(sr.ada_skr, false))
                  and t.latitude is not null
               then nullif(replace(t.latitude::text, ',', '.'), '')::double precision
             else null::double precision
           end) over (partition by t.tanggal, t.nopol
                      order by (case
                                  when ((t.status = any (array['selesai', 'terkirim', 'wa_dibuka'])) or coalesce(sr.ada_skr, false))
                                       and t.latitude is not null then 0
                                  else 1
                                end),
                               (coalesce(t.completed_at, t.proof_uploaded_at, t.wa_opened_at)) desc nulls last) as last_driver_lat,
         first_value(
           case
             when ((t.status = any (array['selesai', 'terkirim', 'wa_dibuka'])) or coalesce(sr.ada_skr, false))
                  and t.longitude is not null
               then nullif(replace(t.longitude::text, ',', '.'), '')::double precision
             else null::double precision
           end) over (partition by t.tanggal, t.nopol
                      order by (case
                                  when ((t.status = any (array['selesai', 'terkirim', 'wa_dibuka'])) or coalesce(sr.ada_skr, false))
                                       and t.longitude is not null then 0
                                  else 1
                                end),
                               (coalesce(t.completed_at, t.proof_uploaded_at, t.wa_opened_at)) desc nulls last) as last_driver_lng
    from public.pre_arrival_tasks t
    left join skr_rekap_task sr on sr.id = t.id
),
jarak_hitung as (
  select b.tanggal,
         b.freight_order,
         b.nopol,
         b.driver_name,
         b.customer_id,
         b.customer_name,
         b.no_delivery,
         b.lat,
         b.lng,
         b.status,
         b.ada_skr,
         b.alasan_skr,
         b.detail_skr,
         b.jadwal_aktif_hari_ini,
         b.status_label,
         b.wa_opened_at,
         b.completed_at,
         b.failure_reason,
         b.urutan_bongkar_mobil,
         b.last_driver_lat,
         b.last_driver_lng,
         case
           when b.lat is not null and b.lng is not null
             then round(((6371 * 2)::double precision * asin(sqrt(
                    power(sin(radians(b.lat - coalesce(b.last_driver_lat, d.depo_lat)) / 2::double precision), 2::double precision)
                    + cos(radians(coalesce(b.last_driver_lat, d.depo_lat)))
                      * cos(radians(b.lat))
                      * power(sin(radians(b.lng - coalesce(b.last_driver_lng, d.depo_lng)) / 2::double precision), 2::double precision))))::numeric, 1)
           else null::numeric
         end as jarak_km
    from base b
    cross join depo d
),
antrean_pintar as (
  select j.tanggal,
         j.freight_order,
         j.nopol,
         j.driver_name,
         j.customer_id,
         j.customer_name,
         j.no_delivery,
         j.lat,
         j.lng,
         j.status,
         j.ada_skr,
         j.alasan_skr,
         j.detail_skr,
         j.jadwal_aktif_hari_ini,
         j.status_label,
         j.wa_opened_at,
         j.completed_at,
         j.failure_reason,
         j.urutan_bongkar_mobil,
         j.last_driver_lat,
         j.last_driver_lng,
         j.jarak_km,
         case
           when j.jadwal_aktif_hari_ini and not j.ada_skr
                and j.status = any (array['belum', 'wa_dibuka', 'menginap'])
             then row_number() over (partition by j.tanggal, j.nopol,
                                       (j.jadwal_aktif_hari_ini and not j.ada_skr
                                        and j.status = any (array['belum', 'wa_dibuka', 'menginap']))
                                     order by (case when j.status = 'wa_dibuka' then 0 else 1 end),
                                              (coalesce(j.jarak_km, 50::numeric) + j.urutan_bongkar_mobil::numeric * 1.5))
           else 0::bigint
         end as estimasi_giliran_aktif
    from jarak_hitung j
)
select tanggal,
       freight_order,
       nopol,
       driver_name,
       customer_id,
       customer_name,
       no_delivery,
       status,
       status_label,
       to_char((completed_at at time zone 'Asia/Jakarta'), 'HH24:MI') as jam_selesai_wib,
       failure_reason,
       greatest(estimasi_giliran_aktif - 1, 0::bigint) as sisa_toko_didepan,
       case
         when not jadwal_aktif_hari_ini
              or ada_skr
              or (status = any (array['selesai', 'terkirim', 'gagal', 'dibatalkan', 'skr', 'batal', 'kendala']))
           then null::text
         else (to_char(greatest((now() at time zone 'Asia/Jakarta'),
                                date_trunc('day', (now() at time zone 'Asia/Jakarta')) + '08:00:00'::interval)
                       + ((round(coalesce(jarak_km, 10::numeric) * 2.5
                                 + (greatest(estimasi_giliran_aktif - 1, 0::bigint) * 15)::numeric) || ' minutes')::interval),
                       'HH24:MI')
               || ' - '
               || to_char(greatest((now() at time zone 'Asia/Jakarta'),
                                   date_trunc('day', (now() at time zone 'Asia/Jakarta')) + '08:00:00'::interval)
                          + (((round(coalesce(jarak_km, 10::numeric) * 2.5
                                     + (greatest(estimasi_giliran_aktif - 1, 0::bigint) * 15)::numeric) + 30) || ' minutes')::interval),
                          'HH24:MI'))
       end as estimasi_jam_wib,
       jadwal_aktif_hari_ini,
       ada_skr,
       alasan_skr,
       detail_skr
  from antrean_pintar;

-- Cek cepat setelah dijalankan (harus di bawah 1 detik):
--   select count(*) from public.ai_pre_arrival_eta;
