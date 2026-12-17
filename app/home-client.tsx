"use client"

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react"
import dynamic from "next/dynamic"
import { ArrowUpRight } from "lucide-react"
import { useTheme } from "@/hooks/use-theme"
import { useComplaintAlerts } from "@/hooks/use-complaint-alerts"

import { supabase } from "@/utils/supabase"
import type { EquipmentFilters } from "@/components/search-bar"
import type { GlobalSearchItem, GlobalSearchGroupCount } from "@/components/molecules/global-search-dropdown"
import {
  AboutPageSkeleton,
  BanPageSkeleton,
  BoardPageSkeleton,
  DashboardPageSkeleton,
  EquipmentPageSkeleton,
  MaintenancePageSkeleton,
  MonitoringPageSkeleton,
  OutboundPageSkeleton,
  SkrPageSkeleton,
  TrafficPageSkeleton,
  WeatherPageSkeleton,
} from "@/components/molecules/view-skeleton"

import { DashboardLayout, type View } from "@/components/templates/dashboard-layout"
import { PageBreadcrumb } from "@/components/molecules/page-breadcrumb"
import { AuthGate } from "@/components/auth-gate"
import { buildAlerts } from "@/lib/alerts"
import { allowedViews, isAdminRole, type AppRole } from "@/lib/roles"
import { fetchSessionRole } from "@/lib/roles-client"

// Tiap menu dimuat sebagai chunk terpisah: chart (recharts ≈ 100 KB+) dan tabel
// besar cuma diunduh saat tabnya dibuka, bukan saat dashboard pertama dimuat.
// SSR dimatikan karena halaman ini sudah wholly client-side (AuthGate
// menampilkan skeleton sampai sesi terverifikasi), jadi tidak ada konten
// yang hilang dari HTML awal.
const DashboardView = dynamic(
  () => import("@/components/organisms/dashboard-view").then((m) => m.DashboardView),
  { ssr: false, loading: DashboardPageSkeleton },
)
const EquipmentTable = dynamic(
  () => import("@/components/organisms/equipment-table").then((m) => m.EquipmentTable),
  { ssr: false, loading: EquipmentPageSkeleton },
)
const MaintenanceTable = dynamic(
  () => import("@/components/organisms/maintenance-table").then((m) => m.MaintenanceTable),
  { ssr: false, loading: MaintenancePageSkeleton },
)
const ServiceMonitoringTable = dynamic(
  () => import("@/components/organisms/service-monitoring-table").then((m) => m.ServiceMonitoringTable),
  { ssr: false, loading: MonitoringPageSkeleton },
)
const AboutView = dynamic(() => import("@/components/organisms/about-view").then((m) => m.AboutView), {
  ssr: false,
  loading: AboutPageSkeleton,
})
const SkrView = dynamic(() => import("@/components/organisms/skr-view").then((m) => m.SkrView), {
  ssr: false,
  loading: SkrPageSkeleton,
})
const OutboundTable = dynamic(
  () => import("@/components/organisms/outbound-table").then((m) => m.OutboundTable),
  { ssr: false, loading: OutboundPageSkeleton },
)
const TaskBoard = dynamic(
  () => import("@/components/organisms/task-board").then((m) => m.TaskBoard),
  { ssr: false, loading: BoardPageSkeleton },
)
const BanAnalysis = dynamic(
  () => import("@/components/organisms/ban-analysis").then((m) => m.BanAnalysis),
  { ssr: false, loading: BanPageSkeleton },
)
const WeatherView = dynamic(
  () => import("@/components/organisms/weather-view").then((m) => m.WeatherView),
  { ssr: false, loading: WeatherPageSkeleton },
)
const TrafficView = dynamic(
  () => import("@/components/organisms/traffic-view").then((m) => m.TrafficView),
  { ssr: false, loading: TrafficPageSkeleton },
)
const PreArrivalAdmin = dynamic(
  () => import("@/components/pre-arrival/admin-pre-arrival").then((m) => m.PreArrivalAdmin),
  { ssr: false, loading: MonitoringPageSkeleton },
)
// Chat AI tidak perlu ikut chunk awal. Setelah pertama dibuka, komponen tetap
// ter-mount (hidden) supaya proses jawaban tidak terputus saat pindah menu.
const AIChat = dynamic(
  () => import("@/components/molecules/ai-chat").then((m) => m.AIChat),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-sm text-muted-foreground">Menyiapkan Midaa…</div>
    ),
  },
)
import { parseNilai, podDateToIso, type SkrDateBounds } from "@/lib/skr-status"
import { daysInMonth } from "@/lib/skr-analytics"
import { startOfZonedDayMonthsAgo, zonedParts, formatDateMedium } from "@/lib/format"
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts"
import { usePageTitle } from "@/hooks/use-page-title"
import { useDebounce } from "@/hooks/use-debounce"

// Kolom minimal yang benar-benar dipakai UI — payload lebih kecil, query lebih cepat.
// type_vehicle (6R/6D/4R/4D) menentukan jumlah panel hotspot di peta Analisa Ban;
// OPSIONAL — unit lama belum tentu punya kolom ini, bila gagal diulang tanpa itu.
const EQUIPMENT_COLS_BASE = "id,equipment_id,license_plate,description,company_code,construction_year,last_odometer,status"
const EQUIPMENT_COLS = `${EQUIPMENT_COLS_BASE},type_vehicle`
let typeVehicleUnavailable = false

function equipmentCols(): string {
  return typeVehicleUnavailable ? EQUIPMENT_COLS_BASE : EQUIPMENT_COLS
}

/** Error PostgREST karena tabel equipment belum punya kolom type_vehicle. */
function isMissingTypeVehicleColumn(message: string): boolean {
  return message.toLowerCase().includes("type_vehicle")
}
const HISTORY_COLS = "id,tanggal,equipment_id,license_plate,nama_barang_atau_jasa,jumlah_harga"
const SERVICE_LOG_COLS = "equipment_id,service_date,next_service_date,next_service_odometer,odometer_at_service"
const OUTBOUND_COLS = "freight_order,no_polisi,jam_out,jam_in,created_at"
/**
 * Menu yang memakai dataset berat — penentu defer fetch (lihat effect
 * fetchSkr/fetchOutbounds di DashboardContent). Analisa memakai keduanya:
 * outbound untuk KPI ritase, SKR untuk KPI sisa kiriman & redelivery.
 */
const NEEDS_SKR_DATA: View[] = ["skr"]
const NEEDS_OUTBOUND: View[] = ["pengiriman"]
// View ringkasan hasil parsing di database (lihat README / SQL di bawah).
// Hanya 5 kolom ini yang dibutuhkan dashboard, sehingga payload jauh lebih kecil.
const SKR_VIEW = 'skr_ringkasan'
//_customer_id & delivery_number ikut diambil supaya dashboard bisa
//mengelompokkan sisa kiriman per toko dan menampilkan nomor dokumen
//(join ke tabel customers dilakukan di sisi aplikasi).
const SKR_VIEW_COLS_BASE = 'license_no,salesman,pod_reason,skr_base_unit,pod_d,qty,nilai,customer_id,delivery_number'

// `salesman_nama` (hasil join ke tabel master `salesman`) ditambahkan
// supaya tabel menampilkan nama, bukan kode S090091477.
//
// Kolom ini OPSIONAL dan itu disengaja. View di database diperbarui
// lewat SQL Editor, sedangkan kode ini ter-deploy lebih dulu — jadi
// ada jendela waktu di mana view belum punya kolom tersebut. Tanpa
// penanganan di bawah, PostgREST membalas "column does not exist",
// isViewUnavailableError() menandainya sebagai "view tidak ada", dan
// seluruh halaman SKR jatuh ke mode baca skr_detail mentah: jauh lebih
// lambat dan memuat 20.000 baris ke browser. Jadi: coba dengan kolom,
// kalau ditolak, sisipkan dan ingat untuk seterusnya.
const SKR_VIEW_COLS = `${SKR_VIEW_COLS_BASE},salesman_nama`

let salesNameUnavailable = false

function skrViewCols(): string {
  return salesNameUnavailable ? SKR_VIEW_COLS_BASE : SKR_VIEW_COLS
}

/** Error PostgREST karena view belum punya kolom salesman_nama. */
function isMissingSalesmanColumn(message: string): boolean {
  return message.toLowerCase().includes('salesman_nama')
}

/**
 * Deteksi error yang membuat view `skr_ringkasan` tidak bisa dipakai, baik
 * karena belum dibuat maupun karena hak aksesnya belum diberikan. Pada kasus
 * tersebut aplikasi turun ke mode cadangan alih-alih menampilkan error.
 */
function isViewUnavailableError(message: string): boolean {
    const m = message.toLowerCase()
    const aboutView = m.includes('skr_ringkasan')
    if (!aboutView && !m.includes('view')) return false
    return (
        m.includes('schema cache') ||
        m.includes('does not exist') ||
        m.includes('permission denied') ||
        m.includes('not authorized') ||
        m.includes('insufficient privilege')
    )
}

const CACHE_KEY = "fleet-cache-v2"
/** Batas aman sebelum parse/setItem; cache yang lebih besar lebih lambat dari manfaatnya. */
const CACHE_MAX_CHARS = 1_500_000

/** Load awal hanya membawa riwayat yang dipakai dashboard + chart 3 bulan. */
const HISTORY_INITIAL_DAYS = 120

function historyCutoffDate(): string {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - HISTORY_INITIAL_DAYS)
  return cutoff.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })
}

interface FleetCache {
  equipments: any[]
  histories: any[]
  serviceLogs: any[]
}

function readCache(): FleetCache | null {
  if (typeof window === "undefined") return null
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    if (raw.length > CACHE_MAX_CHARS) {
      // Cache versi lama bisa berisi arsip penuh. Jangan blokir first paint
      // dengan JSON.parse puluhan ribu baris; buang dan mulai dari network.
      localStorage.removeItem(CACHE_KEY)
      return null
    }
    const parsed = JSON.parse(raw)
    if (
      !Array.isArray(parsed?.equipments) ||
      !Array.isArray(parsed?.histories) ||
      !Array.isArray(parsed?.serviceLogs)
    )
      return null
    return {
      equipments: parsed.equipments,
      histories: parsed.histories,
      serviceLogs: parsed.serviceLogs,
    }
  } catch {
    return null
  }
}

function writeCache(equipments: any[], histories: any[], serviceLogs: any[]) {
  if (typeof window === "undefined") return
  // Jangan stringify ribuan baris di jalur render. Cache boleh menyusul saat
  // main thread idle; data yang tampil tidak menunggu localStorage.
  const persist = async () => {
    try {
      // Jangan tulis ulang data operasional setelah logout. Callback idle
      // bisa datang terlambat, sesudah clearSensitiveBrowserCache() jalan.
      const { data } = await supabase.auth.getSession()
      if (!data.session) return
      const serialized = JSON.stringify({ equipments, histories, serviceLogs })
      if (serialized.length > CACHE_MAX_CHARS) return
      localStorage.setItem(CACHE_KEY, serialized)
    } catch {
      // Kuota localStorage penuh / sesi hilang — cache opsional, abaikan
    }
  }
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  }
  if (w.requestIdleCallback) w.requestIdleCallback(() => void persist(), { timeout: 2000 })
  else window.setTimeout(() => void persist(), 0)
}

/**
 * Dashboard kini di balik gerbang login: hanya user terdaftar (Supabase Auth)
 * yang bisa mengakses. Seluruh isi halaman dipindah ke DashboardContent agar
 * fetch data baru berjalan setelah sesi terverifikasi.
 */
export default function HomePage() {
  return (
    <AuthGate>
      <DashboardContent />
    </AuthGate>
  )
}

function DashboardContent() {
  const { theme, preference: themePreference, toggleTheme } = useTheme()
  // Jadikan 'dashboard' sebagai view default
  const [activeView, setActiveView] = useState<View>('dashboard')
  const [aiChatMounted, setAiChatMounted] = useState(false)
  // Peran user: default paling sempit sampai role selesai dibaca, supaya
  // menu admin tidak sempat tampil ke user terbatas. Fail-closed: user tanpa
  // role di `public.users` — atau saat permintaan peran gagal — tetap terbatas.
  // Sumber peran: kolom `users.role` (lihat lib/roles.ts).
  const [userRole, setUserRole] = useState<AppRole>('terbatas')
  // Jangan jalankan guard menu sebelum role selesai dibaca: kalau tidak,
  // admin yang baru membuka app sempat dianggap terbatas dan dipindah ke
  // Complaint Board sebelum role-nya terbaca.
  const [roleLoaded, setRoleLoaded] = useState(false)
  /** Nama tampilan dari `users.full_name`; email tidak pernah dirender ke UI. */
  const [displayName, setDisplayName] = useState<string | null>(null)

  useEffect(() => {
    const pageClass = "analisa-page"
    document.documentElement.classList.toggle(pageClass, activeView === "analisa")
    return () => document.documentElement.classList.remove(pageClass)
  }, [activeView])

  // Menu adalah halaman terpisah, bukan anchor dalam satu dokumen panjang:
  // selalu mulai dari atas supaya About tidak terbuka di tengah/bawah konten
  // karena mewarisi posisi scroll menu sebelumnya.
  useEffect(() => {
    const scroller = document.getElementById("app-scroll")
    if (scroller) scroller.scrollTo({ top: 0, left: 0, behavior: "auto" })
    else window.scrollTo({ top: 0, left: 0, behavior: "auto" })
  }, [activeView])

  const [filters, setFilters] = useState<EquipmentFilters>({})
  const debouncedSearch = useDebounce(filters.search ?? "", 250)
  // Turunan laban huruf kecil untuk semua filter mémo — didefinisikan awal
  // supaya memo filteredSkr/filteredOutbounds bisa memakainya tanpa TDZ.
  const searchLower = debouncedSearch.toLowerCase()
  const [equipments, setEquipments] = useState<any[]>([])
  const [histories, setHistories] = useState<any[]>([])
  const [serviceLogs, setServiceLogs] = useState<any[]>([])
  const [outbounds, setOutbounds] = useState<any[]>([])
  /** Baris belum scan out (jam_out & jam_in kosong) pada rentang tanggal aktif */
  const [pendingOutbounds, setPendingOutbounds] = useState<any[]>([])
  const [skrDetails, setSkrDetails] = useState<any[]>([])
  /** Daftar customer untuk menerjemahkan customer_id → nama toko di menu SKR */
  const [customers, setCustomers] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [outboundError, setOutboundError] = useState<string | null>(null)
  const [isOutboundFetching, setIsOutboundFetching] = useState(false)
  const [skrError, setSkrError] = useState<string | null>(null)
  const [isSkrFetching, setIsSkrFetching] = useState(false)
  /** Baris bulan sebelumnya — untuk grafik perbandingan di menu SKR */
  const [skrPrevMonth, setSkrPrevMonth] = useState<any[]>([])
  /** true bila data diambil lewat view (filter tanggal di database) */
  const [skrUsesView, setSkrUsesView] = useState(false)
  /** true bila penyaringan tanggal sudah diterapkan oleh query */
  const [skrDateFiltered, setSkrDateFiltered] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Error khusus riwayat biaya; chart tetap menampilkan cache tapi diberi peringatan. */
  const [historyError, setHistoryError] = useState<string | null>(null)

  const isRefreshing = useRef(false)
  /** Cache lokal sudah dirender — prefetch sekunder boleh jalan paralel. */
  const cacheLoaded = useRef(false)
  /** Riwayat penuh sudah dimuat; refresh berikutnya tidak perlu window lagi. */
  const historiesComplete = useRef(false)
  const historyFullFetching = useRef(false)
  /** Naik setiap refresh utama selesai, memicu pengecekan full-history. */
  const [dataEpoch, setDataEpoch] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function loadRole() {
      try {
        // Server membaca `public.users` (role + full_name) dengan service
        // role; browser tidak diberi akses SELECT ke tabel itu.
        const info = await fetchSessionRole()
        if (cancelled) return
        setUserRole(info.role)
        setDisplayName(info.displayName)
      } catch {
        if (!cancelled) {
          setUserRole('terbatas')
          setDisplayName(null)
        }
      } finally {
        if (!cancelled) setRoleLoaded(true)
      }
    }
    void loadRole()
    return () => {
      cancelled = true
    }
  }, [])

  /** Menu yang boleh dibuka peran aktif — dipakai sidebar, search, dan guard. */
  const permittedViews = useMemo(() => allowedViews(userRole), [userRole])

  // Tautan email digest memakai ?view=tugas. Terapkan sekali setelah role
  // diketahui supaya link eksternal langsung membuka papan yang dimaksud,
  // tanpa membuat hydration mismatch saat halaman masih dirender server.
  const deepLinkApplied = useRef(false)
  useEffect(() => {
    if (!roleLoaded || deepLinkApplied.current) return
    deepLinkApplied.current = true
    const requested = new URLSearchParams(window.location.search).get('view') as View | null
    if (!requested || !permittedViews.includes(requested)) return
    setActiveView(requested)
    const url = new URL(window.location.href)
    url.searchParams.delete('view')
    window.history.replaceState({}, '', url)
  }, [roleLoaded, permittedViews])

  // Guard: menu di luar izin (mis. dari shortcut/notifikasi) dipulangkan ke
  // dashboard untuk admin, atau menu pertama yang diizinkan untuk role terbatas.
  useEffect(() => {
    if (!roleLoaded || permittedViews.includes(activeView)) return
    const fallback = permittedViews.includes('dashboard') ? 'dashboard' : permittedViews[0]
    if (fallback) setActiveView(fallback)
  }, [roleLoaded, permittedViews, activeView])

  useKeyboardShortcuts(setActiveView, toggleTheme)

  // Lazy-mount sekali; sesudah itu tetap hidup di latar agar jawaban panjang
  // tidak hilang ketika user pindah menu.
  useEffect(() => {
    if (activeView === 'analisa') setAiChatMounted(true)
  }, [activeView])

  // Hangatkan chunk menu saat browser benar-benar idle. Tanpa ini,
  // kunjungan pertama ke menu menunggu unduh/compile chunk dan menampilkan
  // skeleton lagi padahal datanya mungkin sudah ada di cache. Import ini
  // memakai modul yang sama dengan dynamic() di atas; timeout 5 detik
  // menjaga prefetch tidak berebut bandwidth dengan fetch data awal.
  useEffect(() => {
    if (!roleLoaded) return
    const allowed = new Set(permittedViews)
    const warm = () => {
      // Hanya chunk menu yang memang boleh dibuka role ini. User terbatas
      // tidak perlu mengunduh tabel equipment/maintenance/ban yang besar.
      if (allowed.has("equipment")) void import("@/components/organisms/equipment-table")
      if (allowed.has("maintenance")) void import("@/components/organisms/maintenance-table")
      if (allowed.has("monitoring")) void import("@/components/organisms/service-monitoring-table")
      if (allowed.has("pengiriman")) void import("@/components/organisms/outbound-table")
      if (allowed.has("tugas")) void import("@/components/organisms/task-board")
      if (allowed.has("ban")) void import("@/components/organisms/ban-analysis")
      if (allowed.has("skr")) void import("@/components/organisms/skr-view")
      if (allowed.has("about")) void import("@/components/organisms/about-view")
      if (allowed.has("weather")) void import("@/components/organisms/weather-view")
      if (allowed.has("traffic")) void import("@/components/organisms/traffic-view")
    if (allowed.has("pre-arrival")) void import("@/components/pre-arrival/admin-pre-arrival")
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warm, { timeout: 5000 })
      return () => w.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(warm, 5000)
    return () => window.clearTimeout(timer)
  }, [roleLoaded, permittedViews])

  useEffect(() => {
    // Jangan menarik data admin sebelum peran selesai dibaca. User terbatas
    // tidak boleh menerima payload equipment/histories/service logs sama
    // sekali — pembatasan menu saja bukan pengamanan data.
    if (!roleLoaded) return
    if (!isAdminRole(userRole)) {
      setEquipments([])
      setHistories([])
      setServiceLogs([])
      setError(null)
      setHistoryError(null)
      setIsLoading(false)
      return
    }

    // 1. Cache-first: render data terakhir seketika, tanpa menunggu network
    const cached = readCache()
    if (cached) {
      cacheLoaded.current = true
      setEquipments(cached.equipments)
      setHistories(cached.histories)
      setServiceLogs(cached.serviceLogs)
      setIsLoading(false)
    }

    // 2. Selalu refresh di background agar data tetap segar (stale-while-revalidate)
    let lastRefreshStartedAt = 0
    let hasRenderedData = Boolean(cached)
    async function fetchData() {
      if (isRefreshing.current) return
      isRefreshing.current = true
      if (!hasRenderedData) setIsLoading(true)

      try {
        // Tab yang lama terbuka di ponsel bisa memegang access token yang
        // sudah kedaluwarsa. Refresh dulu sebelum query agar request tidak
        // jatuh sebagai anon dan membuat chart terus memakai cache lama.
        try {
          const { data: authData } = await supabase.auth.getSession()
          const expiresAt = authData.session?.expires_at
          if (expiresAt && expiresAt * 1000 - Date.now() < 60_000) {
            await supabase.auth.refreshSession()
          }
        } catch {
          // Kalau refresh gagal, error query di bawah yang akan dilaporkan.
        }

        const fetchHistories = async () => {
          const query = () => {
            const request = supabase
              .from('maintenance_histories')
              .select(HISTORY_COLS)
              .order('tanggal', { ascending: false })
              .limit(20000)
            // First paint tidak boleh menunggu seluruh arsip. Riwayat penuh
            // dimuat on-demand setelah dashboard tampil.
            return historiesComplete.current
              ? request
              : request.gte('tanggal', historyCutoffDate())
          }
          const first = await query()
          if (!first.error) return first
          // Retry sekali setelah refresh token: cukup untuk sesi yang baru
          // kedaluwarsa atau koneksi seluler yang sempat putus.
          try {
            await supabase.auth.refreshSession()
          } catch {
            // Query kedua tetap dijalankan; error aslinya yang dilaporkan.
          }
          return query()
        }

        const [eqResponse, histResponse, serviceResponse] = await Promise.all([
          supabase.from('equipment').select(equipmentCols()).order('created_at', { ascending: false }),
          // Batas atas menjaga payload tetap wajar. Histories tetap bisa
          // difilter di UI; query tanpa limit adalah jalur OOM/lambat saat
          // data bertambah.
          fetchHistories(),
          supabase
            .from('service_logs')
            .select(SERVICE_LOG_COLS)
            .order('service_date', { ascending: false })
            .limit(5000),
        ])

        if (eqResponse.error) {
          // Kolom type_vehicle belum ada di database → ulangi sekali tanpa itu,
          // supaya sisa kolom equipment tetap tampil dan peta ban tetap jalan
          // (dropdown-nya nanti jatuh ke mode "semua unit 6 panel").
          if (isMissingTypeVehicleColumn(eqResponse.error.message)) {
            typeVehicleUnavailable = true
            const retry = await supabase
              .from('equipment')
              .select(equipmentCols())
              .order('created_at', { ascending: false })
            if (retry.error) setError(retry.error.message)
            else {
              setError(null)
              setEquipments(retry.data || [])
            }
          } else {
            setError(eqResponse.error.message)
          }
        }
        else {
          setError(null)
          setEquipments(eqResponse.data || [])
        }

        if (histResponse.error) {
          setHistoryError(histResponse.error.message)
        } else {
          setHistoryError(null)
          setHistories(histResponse.data || [])
        }
        if (!serviceResponse.error) setServiceLogs(serviceResponse.data || [])

        if (
          !historiesComplete.current &&
          !eqResponse.error &&
          !histResponse.error &&
          !serviceResponse.error
        ) {
          // Cache sengaja menyimpan window ringan saja; arsip penuh tidak
          // dimasukkan supaya localStorage tidak cepat penuh.
          writeCache(eqResponse.data || [], histResponse.data || [], serviceResponse.data || [])
        }
      } catch (fetchError) {
        // Misal env Supabase belum terisi atau jaringan gagal — tampilkan pesan, jangan crash
        const message = fetchError instanceof Error ? fetchError.message : 'Gagal memuat data'
        setError(message)
        setHistoryError(message)
      } finally {
        hasRenderedData = true
        setIsLoading(false)
        isRefreshing.current = false
        setDataEpoch((value) => value + 1)
      }
    }

    // Dashboard sering dibiarkan terbuka lama. Tanpa ini, data yang baru
    // dimasukkan ke Supabase tidak pernah muncul sampai halaman di-reload —
    // chart bisa tetap kosong padahal database sudah berisi data bulan ini.
    // Revalidasi saat tab kembali aktif, dibatasi 30 detik agar tidak
    // menembak query berulang ketika user sekadar pindah jendela.
    const refreshIfVisible = () => {
      if (document.visibilityState === 'hidden') return
      if (isRefreshing.current) return
      if (Date.now() - lastRefreshStartedAt < 30_000) return
      lastRefreshStartedAt = Date.now()
      void fetchData()
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshIfVisible()
    }
    const handleManualRefresh = () => {
      lastRefreshStartedAt = Date.now()
      void fetchData()
    }

    lastRefreshStartedAt = Date.now()
    fetchData()
    window.addEventListener('focus', refreshIfVisible)
    window.addEventListener('online', refreshIfVisible)
    window.addEventListener('fleet:refresh-data', handleManualRefresh)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      window.removeEventListener('focus', refreshIfVisible)
      window.removeEventListener('online', refreshIfVisible)
      window.removeEventListener('fleet:refresh-data', handleManualRefresh)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [roleLoaded, userRole])

  // Arsip penuh dimuat hanya saat dibutuhkan: menu yang menghitung biaya
  // sepanjang waktu, atau search lintas menu. Dashboard dan chart sudah cukup
  // dengan window 120 hari di atas.
  useEffect(() => {
    if (!roleLoaded || !isAdminRole(userRole)) return
    if (isLoading || isRefreshing.current) return
    const needsFullHistory =
      activeView === 'equipment' || activeView === 'maintenance' || !!searchLower
    if (!needsFullHistory || historiesComplete.current || historyFullFetching.current) return

    historyFullFetching.current = true
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('maintenance_histories')
          .select(HISTORY_COLS)
          .order('tanggal', { ascending: false })
          .limit(20000)
        if (error) {
          setHistoryError(error.message)
          return
        }
        historiesComplete.current = true
        setHistories(data || [])
        setHistoryError(null)
      } finally {
        historyFullFetching.current = false
      }
    })()
  }, [roleLoaded, userRole, activeView, searchLower, isLoading, dataEpoch])

  //_Nama toko untuk menu SKR — hanya id + nama yang diambil, lewat view
  //customers_ringkas supaya telephone_number & nik_salesman tidak ikut
  //terekspos ke kunci anon. Kegagalan fetch ini tidak boleh mengganggu
  //menu lain. Defer: master data ini hanya dipakai menu SKR & Analisa,
  //jadi di-fetch saat menu itu pertama dibuka — buka awal dashboard
  //tidak lagi menunggu query ekstra.
  //Global search juga memicu fetch: hasil pencarian nama toko di dropdown
  //butuh master ini meski menu SKR belum pernah dibuka (fetch hanya
  //sekaligus lewat flag customersFetched).
  const customersFetched = useRef(false)
  useEffect(() => {
    if (!NEEDS_SKR_DATA.includes(activeView) && !searchLower) return
    if (customersFetched.current) return
    customersFetched.current = true
    let cancelled = false
    supabase
      .from('customers_ringkas')
      .select('customer_id,customer_name')
      .limit(20000)
      .then(({ data, error }) => {
        if (!cancelled && !error) setCustomers(data || [])
      })
    return () => {
      cancelled = true
    }
  }, [activeView, searchLower])

  // armada_outbound di-fetch terpisah sesuai rentang tanggal menu Pengiriman
  // — tanpa ini, seluruh tabel besar ikut termuat setiap kali app dibuka.
  const fetchOutbounds = useCallback(async (from: string, to: string) => {
    // Rentang kosong berarti "Semua tanggal" (preset di DateRangeField).
    // Format hanya divalidasi untuk tanggal yang benar-benar diisi; input
    // setengah terisi dibiarkan sebagai rentang terbuka satu sisi.
    const datePattern = /^\d{4}-\d{2}-\d{2}$/
    const hasFrom = from !== ''
    const hasTo = to !== ''
    if ((hasFrom && !datePattern.test(from)) || (hasTo && !datePattern.test(to))) {
      setOutboundError('Rentang tanggal tidak valid. Pilih tanggal dari dan sampai.')
      return
    }
    // Bila rentang terbalik (dari > sampai), balik otomatis agar hasilnya
    // konsisten alih-alih kosong tanpa penjelasan.
    const [start, end] = hasFrom && hasTo && from > to ? [to, from] : [from, to]
    const noRange = !hasFrom && !hasTo

    setIsOutboundFetching(true)
    try {
      // Batas akhir +1 hari (lt) karena jam_out berisi jam.
      let toNext: Date | null = null
      if (hasTo) {
        toNext = new Date(`${end}T00:00:00+07:00`)
        toNext.setDate(toNext.getDate() + 1)
      }
      let filters = supabase.from('armada_outbound').select(OUTBOUND_COLS)
      if (hasFrom) filters = filters.gte('jam_out', `${start}T00:00:00+07:00`)
      if (toNext) filters = filters.lt('jam_out', toNext.toISOString())
      let query = filters.order('jam_out', { ascending: false })
      // Tanpa rentang sama sekali, seluruh riwayat bisa puluhan ribu baris —
      // batasi supaya payload tetap wajar.
      if (noRange) query = query.limit(10000)

      // Order yang belum scan out tidak punya jam_out, jadi tidak ikut rentang
      // jam_out di atas. Ambil terpisah dengan rentang created_at yang sama
      // untuk tile "Total Mobil Belum Scan Out".
      let pendingQuery = supabase
        .from('armada_outbound')
        .select('freight_order,no_polisi,created_at')
        .is('jam_out', null)
        .is('jam_in', null)
      if (hasFrom) pendingQuery = pendingQuery.gte('created_at', `${start}T00:00:00+07:00`)
      if (toNext) pendingQuery = pendingQuery.lt('created_at', toNext.toISOString())
      pendingQuery = pendingQuery.order('created_at', { ascending: false }).limit(1000)

      const [res, pendingRes] = await Promise.all([query, pendingQuery])
      if (res.error) {
        setOutboundError(res.error.message)
      } else {
        setOutboundError(null)
        setOutbounds(res.data || [])
      }
      setPendingOutbounds(pendingRes.error ? [] : pendingRes.data || [])
    } catch (e) {
      setOutboundError(e instanceof Error ? e.message : 'Gagal memuat pengiriman')
    } finally {
      setIsOutboundFetching(false)
    }
  }, [])

  // Rentang tanggal menu Pengiriman & SKR — default 30 hari terakhir (WIB).
  const defaultRange = () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })
    const start = new Date(`${today}T00:00:00+07:00`)
    start.setDate(start.getDate() - 29)
    return { from: start.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), to: today }
  }

  const [outboundRange, setOutboundRange] = useState(defaultRange)
  const [skrRange, setSkrRange] = useState(defaultRange)

  const handleOutboundRangeChange = useCallback((from: string, to: string) => {
    setOutboundRange({ from, to })
  }, [])

  const handleSkrRangeChange = useCallback((from: string, to: string) => {
    setSkrRange({ from, to })
  }, [])

  useEffect(() => {
    //_Defer ke menu yang memakainya (Pengiriman & Analisa) — pembukaan
    //aplikasi di Dashboard tidak menghabiskan query outbound dulu.
    //Masuk menu (activeView berubah) selalu memicu fetch → data segar
    //per kunjungan; keluar-masuk cepat tetap ringan (satu query 30 hari).
    if (!NEEDS_OUTBOUND.includes(activeView)) return
    fetchOutbounds(outboundRange.from, outboundRange.to)
  }, [fetchOutbounds, activeView, outboundRange.from, outboundRange.to])

  // Dashboard SKR membaca view `skr_ringkasan` yang mengupah parsing pod_date &
  // skr_value ke database. Bila view belum dibuat, aplikasi otomatis turun ke
  // mode cadangan: baca kolom mentah lalu parsing di sisi browser.
  const fetchSkr = useCallback(async (from: string, to: string, includeComparison = true) => {
    setIsSkrFetching(true)
    // Tiga bulan kalender terakhir (WIB) — bulan berjalan, bulan sebelumnya,
    // dan dua bulan yang lalu. Grafik bisa membandingkan Sep vs Agu saat
    // bulan berjalan masih kosong (awal bulan, upload POD tertinggal),
    // jadi jendela ketiga harus tersedia tanpa fetch ulang.
    const windows = [0, 1, 2].map((back) => {
      const p = zonedParts(new Date(startOfZonedDayMonthsAgo(back)))!
      const mm = String(p.month).padStart(2, '0')
      return {
        from: `${p.year}-${mm}-01`,
        to: `${p.year}-${mm}-${String(daysInMonth(p.year, p.month)).padStart(2, '0')}`,
      }
    })
    const curFrom = windows[0].from
    const curTo = windows[0].to
    const prevFrom = windows[1].from
    const prevTo = windows[1].to
    const prev2From = windows[2].from
    const prev2To = windows[2].to
    try {
      const runMainQuery = async (cols: string) => {
        let query = supabase.from(SKR_VIEW).select(cols).not('pod_d', 'is', null)
        if (from) query = query.gte('pod_d', from)
        if (to) query = query.lte('pod_d', to)
        return query.order('pod_d', { ascending: false }).limit(20000)
      }

      let { data, error } = await runMainQuery(skrViewCols())

      // View versi lama belum punya salesman_nama → ulangi tanpa kolom itu
      // (nilai display akan jatuh ke NIK, functionality tetap utuh).
      if (error && isMissingSalesmanColumn(error.message)) {
        salesNameUnavailable = true
        ;({ data, error } = await runMainQuery(skrViewCols()))
      }

      if (!error) {
        setSkrError(null)
        setSkrUsesView(true)
        setSkrDateFiltered(true)
        setSkrDetails(data || [])
        // Grafik butuh dua bulan penuh (plus satu jendela cadangan untuk
        // auto-shift awal bulan). Bila rentang filter sudah mencakup ketiga
        // bulan, komponen cukup memakai data yang sama — tandai dengan prev
        // bulan kosong. Kalau tidak, fetch tiga jendela bulan terpisah.
        // Dashboard/cari global hanya butuh agregat rentang aktif, jadi jangan
        // ikut menembak tiga query bulanan tambahan (bisa sampai 60k baris).
        if (!includeComparison || (from <= prev2From && to >= curTo)) {
          setSkrPrevMonth([])
        } else {
          const cols = skrViewCols()
          const [curRes, prevRes, prev2Res] = await Promise.all([
            supabase.from(SKR_VIEW).select(cols).not('pod_d', 'is', null).gte('pod_d', curFrom).lte('pod_d', curTo).limit(20000),
            supabase.from(SKR_VIEW).select(cols).not('pod_d', 'is', null).gte('pod_d', prevFrom).lte('pod_d', prevTo).limit(20000),
            supabase.from(SKR_VIEW).select(cols).not('pod_d', 'is', null).gte('pod_d', prev2From).lte('pod_d', prev2To).limit(20000),
          ])
          setSkrPrevMonth([
            ...(curRes.error ? [] : curRes.data || []),
            ...(prevRes.error ? [] : prevRes.data || []),
            ...(prev2Res.error ? [] : prev2Res.data || []),
          ])
        }
        return
      }

      // View belum tersedia → mode cadangan, parsing di sisi aplikasi.
      if (isViewUnavailableError(error.message)) {
        const { data: raw, error: rawError } = await supabase
          .from('skr_detail')
          .select('license_no,salesman,pod_reason,skr_base_unit,pod_date,skr_sales_unit,skr_value,customer_id,delivery_number')
          .limit(20000)
        if (rawError) {
          setSkrError(rawError.message)
          return
        }
        setSkrError(null)
        setSkrUsesView(false)
        setSkrDateFiltered(false)
        const mapped = (raw || []).map((row) => ({
          license_no: row.license_no,
          salesman: row.salesman,
          // Mode cadangan membaca skr_detail langsung, yang tidak punya
          // kolom salesman_nama (hasil join ada di view). Kosongkan saja:
          // display sudah jatuh ke NIK, sama seperti sebelum ada master
          // sales ini.
          salesman_nama: null,
          pod_reason: row.pod_reason,
          skr_base_unit: row.skr_base_unit,
          customer_id: row.customer_id,
          delivery_number: row.delivery_number,
          pod_d: podDateToIso(row.pod_date),
          qty: Number(row.skr_sales_unit ?? 0) || 0,
          nilai: parseNilai(row.skr_value),
        }))
        setSkrDetails(mapped)
        // Mode cadangan memuat seluruh baris — slice per bulan dilakukan di
        // komponen memakai batas tanggal yang sama.
        setSkrPrevMonth(mapped)
        return
      }

      setSkrError(error.message)
    } catch (e) {
      setSkrError(e instanceof Error ? e.message : 'Gagal memuat data SKR')
    } finally {
      setIsSkrFetching(false)
    }
  }, [])

  // Rentang tanggal yang benar-benar ada di data — untuk umpan balik ke user
  // saat rentang pilihannya tidak membuahkan hasil. Ambil dengan dua query kecil.
  const [skrBounds, setSkrBounds] = useState<SkrDateBounds>({
    minIso: null,
    maxIso: null,
  })

  const fetchSkrBounds = useCallback(async () => {
    try {
      const opts = { select: 'pod_d', not: ['pod_d', 'is', null] } as const
      const [minRes, maxRes] = await Promise.all([
        supabase.from(SKR_VIEW).select(opts.select).not(...opts.not).order('pod_d', { ascending: true }).limit(1),
        supabase.from(SKR_VIEW).select(opts.select).not(...opts.not).order('pod_d', { ascending: false }).limit(1),
      ])

      // View belum ada → hitung batas dari data yang sudah dimuat
      if (minRes.error || maxRes.error) {
        let minIso: string | null = null
        let maxIso: string | null = null
        for (const row of skrDetails) {
          const iso = row.pod_d
          if (!iso) continue
          if (minIso == null || iso < minIso) minIso = iso
          if (maxIso == null || iso > maxIso) maxIso = iso
        }
        setSkrBounds({ minIso, maxIso })
        return
      }

      setSkrBounds((prev) => ({
        ...prev,
        minIso: minRes.data?.[0]?.pod_d ?? null,
        maxIso: maxRes.data?.[0]?.pod_d ?? null,
      }))
    } catch {
      // Gagal mengambil batas rentang tidak kritis — abaikan
    }
    //_skrDetails sengaja jadi dependensi: pada mode cadangan batas dihitung
    //dari baris yang sudah dimuat, jadi harus ikut berubah saat data berganti.
  }, [skrDetails])

  //_Batas hanya perlu diambil ulang saat mode cadangan; pada mode view
  //dua query kecil di atas cukup dijalankan sekali.
  const skrBoundsFetched = useRef(false)
  useEffect(() => {
    //_Defer: pemilih rentang cuma ada di menu SKR.
    if (activeView !== 'skr') return
    if (skrBoundsFetched.current && skrUsesView) return
    skrBoundsFetched.current = true
    fetchSkrBounds()
  }, [activeView, fetchSkrBounds, skrUsesView])

  useEffect(() => {
    //_Defer ke menu yang memakainya (SKR & Analisa) — jendela 3 bulan ×
    //20k baris bukan muatan kecil; jangan diunduh sebelum dipakai.
    //Global search juga memicu muat PERTAMA: dropdown hasil harus bisa
    //menemukan SKR meski menu SKR belum pernah dibuka. Refetch pada tiap
    //ketikan dihindari bila data sudah ada; menu SKR tetap refetch bila
    //rentangnya diubah.
    const isSkrView = NEEDS_SKR_DATA.includes(activeView)
    if (!isSkrView && (!searchLower || skrDetails.length > 0)) return
    if (isSkrView) {
      fetchSkr(skrRange.from, skrRange.to)
    } else {
      // Pencarian lintas menu cukup memindai rentang utama; data grafik
      // bulanan baru dimuat saat menu SKR benar-benar dibuka.
      fetchSkr('', '', false)
    }
  }, [fetchSkr, activeView, skrRange.from, skrRange.to, searchLower, skrDetails.length])

  // ── Hydrate kartu menu dashboard ──
  // Kartu "Ringkasan menu" mewakili semua menu, termasuk SKR & Pengiriman.
  // Datanya deferred; bila dashboard dibuka dan datanya masih kosong, muat
  // sekali di latar ~0.8s setelah mount supaya render pertama tetap instan —
  // jika sudah termuat (mis. lewat pencarian) tidak ada query tambahan.
  //
  // Flag "sudah pernah terbang" diset DI DALAM callback timer, bukan saat
  // efek disiapkan: React Strict Mode menjalankan setup→cleanup→setup dua
  // kali di dev — cleanup membatalkan timer pertama, dan bila flag sudah
  // terisi, setup kedua mundur tanpa menjadwalkan ulang → fetch tak pernah
  // jalan (bug yang kemarin bikin kartu selalu tampil "belum dimuat").
  const dashboardHydrated = useRef(false)
  useEffect(() => {
    if (activeView !== 'dashboard' || !roleLoaded) return

    let t: number | null = null
    let disposed = false
    const attempt = () => {
      if (disposed || dashboardHydrated.current) return
      // Cold start: tunggu refresh utama selesai. Sebelumnya timer 800ms bisa
      // menembak SKR/outbound saat histories 20k masih diunduh, sehingga data
      // yang menahan dashboard justru berebut bandwidth. Kalau cache sudah
      // tampil, prefetch boleh paralel karena konten utama sudah terlihat.
      if (isRefreshing.current && !cacheLoaded.current) {
        t = window.setTimeout(attempt, 800)
        return
      }
      dashboardHydrated.current = true
      if (outbounds.length === 0) fetchOutbounds(outboundRange.from, outboundRange.to)
      if (skrDetails.length === 0) fetchSkr(skrRange.from, skrRange.to, false)
    }
    t = window.setTimeout(attempt, 1200)
    return () => {
      disposed = true
      if (t != null) window.clearTimeout(t)
    }
  }, [activeView, roleLoaded, outbounds.length, skrDetails.length, fetchOutbounds, fetchSkr, outboundRange.from, outboundRange.to, skrRange.from, skrRange.to])

  const equipmentByPlate = useMemo(() => {
    const map = new Map<string, { equipment_id?: string; description?: string }>()
    for (const eq of equipments) {
      if (eq.license_plate) {
        map.set(String(eq.license_plate), {
          equipment_id: eq.equipment_id,
          description: eq.description,
        })
      }
    }
    return map
  }, [equipments])

  //_customer_id di skr_detail bigint sedangkan customers.customer_id TEXT —
  //join lewat normalisasi string ke peta id → nama toko.
  const customerById = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of customers) {
      if (c.customer_id != null) map.set(String(c.customer_id).trim(), String(c.customer_name ?? ''))
    }
    return map
  }, [customers])

  // Baris SKR sudah difilter tanggal oleh query bila view aktif. Pada mode
  // cadangan (view belum ada) penyaringan tetap dilakukan di sini.
  // Pencarian header ikut menyaring: nopol, salesman, nomor dokumen, POD reason.
  const filteredSkr = useMemo(() => {
    let rows = skrDetails
    if (!skrDateFiltered && (skrRange.from || skrRange.to)) {
      rows = rows.filter((row) => {
        const iso = row.pod_d
        if (!iso) return false
        if (skrRange.from && iso < skrRange.from) return false
        if (skrRange.to && iso > skrRange.to) return false
        return true
      })
    }
    if (searchLower) {
      rows = rows.filter((row) => {
        // Nama toko hasil join customer_id → customers_ringkas, ikut menyaring
        const toko = customerById.get(String(row.customer_id ?? '').trim()) ?? ''
        return (
          row.license_no?.toLowerCase().includes(searchLower) ||
          row.salesman?.toLowerCase().includes(searchLower) ||
          row.salesman_nama?.toLowerCase().includes(searchLower) ||
          row.delivery_number?.toLowerCase().includes(searchLower) ||
          row.pod_reason?.toLowerCase().includes(searchLower) ||
          toko.toLowerCase().includes(searchLower) ||
          String(row.customer_id ?? '').includes(searchLower)
        )
      })
    }
    return rows
  }, [skrDetails, skrDateFiltered, skrRange.from, skrRange.to, searchLower, customerById])

  // Filter & turunannya di-mêmoize agar tidak dihitung ulang pada setiap render

  const filteredEquipments = useMemo(() => {
    return equipments.filter((item) => {
      const matchesSearch = searchLower
        ? (item.equipment_id?.toLowerCase().includes(searchLower) ||
          item.description?.toLowerCase().includes(searchLower) ||
          item.license_plate?.toLowerCase().includes(searchLower))
        : true;
      const matchesStatus = filters.status ? item.status === filters.status : true;
      return matchesSearch && matchesStatus;
    })
  }, [equipments, searchLower, filters.status])

  const availableCount = useMemo(
    () => equipments.filter(item => item.status === 'Available').length,
    [equipments]
  );

  const filteredGlobalHistories = useMemo(() => {
    if (!searchLower) return histories;
    return histories.filter((item) =>
      item.nama_barang_atau_jasa?.toLowerCase().includes(searchLower) ||
      item.license_plate?.toLowerCase().includes(searchLower) ||
      item.equipment_id?.toLowerCase().includes(searchLower)
    );
  }, [histories, searchLower])

  const filteredOutbounds = useMemo(() => {
    if (!searchLower) return outbounds
    return outbounds.filter(
      (o) =>
        String(o.no_polisi ?? "").toLowerCase().includes(searchLower) ||
        String(o.freight_order ?? "").toLowerCase().includes(searchLower),
    )
  }, [outbounds, searchLower])

  const filteredPendingOutbounds = useMemo(() => {
    if (!searchLower) return pendingOutbounds
    return pendingOutbounds.filter(
      (o) =>
        String(o.no_polisi ?? "").toLowerCase().includes(searchLower) ||
        String(o.freight_order ?? "").toLowerCase().includes(searchLower),
    )
  }, [pendingOutbounds, searchLower])

  /** Hasil pencarian lintas menu untuk dropdown search header (pola command
   *  palette). Data mentah — BUKAN hasil filter view aktif — supaya mencari
   *  berasal dari Dashboard pun tetap mendapat jawaban. Masing-masing grup
   *  maksimal 5 item; hitungan lengkap ada di footer dropdown. */
  const searchResults = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    if (!q) return { items: [] as GlobalSearchItem[], counts: [] as GlobalSearchGroupCount[] }

    const items: GlobalSearchItem[] = []
    const counts: GlobalSearchGroupCount[] = []

    // Equipment → menu Equipment
    const eqHits = equipments.filter(
      (it) =>
        it.equipment_id?.toLowerCase().includes(q) ||
        it.description?.toLowerCase().includes(q) ||
        it.license_plate?.toLowerCase().includes(q),
    )
    counts.push({ label: "Equipment", view: "equipment", count: eqHits.length })
    for (const it of eqHits.slice(0, 5)) {
      items.push({
        view: "equipment",
        group: "Equipment",
        title: it.license_plate || it.equipment_id || "(tanpa nopol)",
        subtitle: [it.equipment_id, it.description, it.status].filter(Boolean).join(" · "),
      })
    }

    // Riwayat perbaikan → menu Histories
    const hisHits = histories.filter(
      (h) =>
        h.nama_barang_atau_jasa?.toLowerCase().includes(q) ||
        h.license_plate?.toLowerCase().includes(q) ||
        h.equipment_id?.toLowerCase().includes(q),
    )
    counts.push({ label: "Histories", view: "maintenance", count: hisHits.length })
    for (const h of hisHits.slice(0, 5)) {
      items.push({
        view: "maintenance",
        group: "Histories",
        title: h.nama_barang_atau_jasa || "(tanpa uraian)",
        subtitle: [h.license_plate, h.tanggal ? formatDateMedium(h.tanggal) : ""].filter(Boolean).join(" · "),
      })
    }

    // SKR → menu SKR (data mentah, bukan potongan rentang tanggal aktif;
    // nama toko hasil join customer_id ikut dicocokkan)
    const skrHits = skrDetails.filter((r) => {
      const toko = customerById.get(String(r.customer_id ?? '').trim()) ?? ''
      return (
        r.license_no?.toLowerCase().includes(q) ||
        r.salesman?.toLowerCase().includes(q) ||
        r.salesman_nama?.toLowerCase().includes(q) ||
        r.delivery_number?.toLowerCase().includes(q) ||
        r.pod_reason?.toLowerCase().includes(q) ||
        toko.toLowerCase().includes(q) ||
        String(r.customer_id ?? '').includes(q)
      )
    })
    counts.push({ label: "SKR", view: "skr", count: skrHits.length })
    for (const r of skrHits.slice(0, 5)) {
      items.push({
        view: "skr",
        group: "SKR",
        title: r.license_no || "(tanpa nopol)",
        subtitle: [
          customerById.get(String(r.customer_id ?? '').trim()),
          r.delivery_number,
          r.salesman_nama || r.salesman,
        ]
          .filter(Boolean)
          .join(" · "),
      })
    }

    // Pengiriman → menu Pengiriman (freight order + nopol + kendala jam)
    const outHits = outbounds.filter(
      (o) =>
        String(o.no_polisi ?? "").toLowerCase().includes(q) ||
        String(o.freight_order ?? "").toLowerCase().includes(q),
    )
    counts.push({ label: "Pengiriman", view: "pengiriman", count: outHits.length })
    for (const o of outHits.slice(0, 5)) {
      items.push({
        view: "pengiriman",
        group: "Pengiriman",
        title: o.freight_order || o.no_polisi || "(tanpa FO)",
        subtitle: o.no_polisi && o.freight_order ? o.no_polisi : "",
      })
    }

    // Role terbatas hanya melihat grup menu yang boleh dibukanya — hasil
    // Equipment/Histories/Ban tidak boleh muncul sebagai pintasan.
    return {
      items: items.filter((item) => permittedViews.includes(item.view)),
      counts: counts.filter((group) => permittedViews.includes(group.view)),
    }
  }, [equipments, histories, skrDetails, outbounds, customerById, debouncedSearch, permittedViews])

  const handleViewChange = useCallback((view: View) => {
    setActiveView(view)
    // Reset filter saat pindah menu, tapi kata kunci search header TETAP —
    // search global sekarang lintas menu: sekali ketik, semua menu ikut saringan.
    setFilters((prev) => (prev.search ? { search: prev.search } : {}))
  }, [])

  /** Input search header menulis langsung ke filters.search (respond instan);
   *  pemfilteran berat pakai debouncedSearch supaya tidak chaque ketikan. */
  const handleSearchChange = useCallback((value: string) => {
    setFilters((prev) => ({ ...prev, search: value || undefined }))
  }, [])

  // Konfigurasi Header Dinamis
  const headerInfo: Record<View, { title: string; desc: string }> = {
    dashboard: { title: 'Dashboard', desc: 'Prioritas harian armada dan pengiriman.' },
    tugas: { title: 'Complaint Board', desc: 'Follow-up komplain pengiriman.' },
    review: { title: 'Review', desc: 'Rekap komplain per nopol untuk evaluasi dan tindakan.' },
    equipment: { title: 'Daftar Equipment', desc: 'Aset armada dan riwayat perawatan.' },
    maintenance: { title: 'Semua Riwayat Maintenance', desc: 'Riwayat perbaikan seluruh unit.' },
    monitoring: { title: 'Servis Rutin', desc: 'Jadwal servis rutin tiap unit.' },
    about: { title: 'Tentang Aplikasi', desc: 'Kisah di balik pengembangan Fleet Management System v2.' },
    skr: { title: 'SKR', desc: 'Sisa kiriman per armada dan sales.' },
    pengiriman: { title: 'Pengiriman', desc: 'Jam keluar, jam kembali, dan durasi.' },
    'pre-arrival': { title: 'Pre Arrival', desc: 'Notifikasi toko H-30 via WhatsApp driver.' },
    ban: { title: 'Ban', desc: 'Kondisi ban per unit dari pemeriksaan driver.' },
    weather: { title: 'Perkiraan Cuaca', desc: 'Cuaca dan risiko perjalanan per daerah.' },
    traffic: { title: 'Monitoring Lalu Lintas', desc: 'Kondisi lalu lintas rute.' },
    analisa: { title: 'Analisa', desc: 'Asisten AI data operasional.' },
  }

  // Jejak halaman menggantikan judul + subjudul. SKR tetap memakai heading
  // sendiri, dan Cuaca menampilkan breadcrumb sekaligus heading.
  // Root "Midaa" bukan rute terpisah; parent menandai grup menu di sidebar.
  const breadcrumbTrail: Record<View, string[]> = {
    dashboard: ['Midaa', 'Dashboard'],
    tugas: ['Midaa', 'Ekspedisi', 'Complaint Board'],
    review: ['Midaa', 'Ekspedisi', 'Review'],
    equipment: ['Midaa', 'Fleet', 'Equipment'],
    maintenance: ['Midaa', 'Fleet', 'Histories'],
    monitoring: ['Midaa', 'Fleet', 'Servis Rutin'],
    ban: ['Midaa', 'Fleet', 'Ban'],
    analisa: ['Midaa', 'Ekspedisi', 'Analisa'],
    skr: ['Midaa', 'Ekspedisi', 'SKR'],
    pengiriman: ['Midaa', 'Ekspedisi', 'Pengiriman'],
    'pre-arrival': ['Midaa', 'Ekspedisi', 'Pre Arrival'],
    weather: ['Midaa', 'Ekspedisi', 'Perkiraan Cuaca'],
    traffic: ['Midaa', 'Ekspedisi', 'Traffic'],
    about: ['Midaa', 'Tentang Aplikasi'],
  }

  // Placeholder search global di header, mengikuti konteks menu aktif
  const searchPlaceholder =
    activeView === 'tugas' || activeView === 'review'
      ? 'Cari komplain… (sales, plat, delivery, FO, ID/nama toko)'
    : activeView === 'equipment' ? 'Cari equipment… (ID, deskripsi, nopol)'
    : activeView === 'maintenance' ? 'Cari riwayat perbaikan… (barang/jasa, nopol)'
    : activeView === 'monitoring' ? 'Cari unit untuk servis rutin… (ID, nopol)'
    : activeView === 'skr' ? 'Cari SKR… (nopol, salesman, nomor dokumen)'
    : activeView === 'pengiriman' ? 'Cari pengiriman… (nopol, freight order)'
    : activeView === 'pre-arrival' ? 'Cari pre arrival… (toko, nopol, freight order)'
    : 'Cari data… (equipment, riwayat, SKR, pengiriman)'

  // Title tab browser mengikuti menu aktif — rapi di riwayat tab & bookmark.
  usePageTitle(headerInfo[activeView].title)

  // Peringatan operasional untuk lonceng di header. Dihitung ulang tiap 5
  // menit supaya ambang keterlambatan pengiriman dan umur komplain ikut
  // berjalan tanpa reload.
  const [alertTick, setAlertTick] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setAlertTick((t) => t + 1), 5 * 60 * 1000)
    return () => window.clearInterval(id)
  }, [])
  // Tiket komplain dimuat terpisah dari papan karena lonceng hidup di semua
  // menu; hook ini mendengarkan perubahan dari papan.
  const complaintAlertTasks = useComplaintAlerts()
  const alerts = useMemo(
    () => buildAlerts({
      equipments,
      serviceLogs,
      outbounds,
      tasks: complaintAlertTasks,
    }),
    // alertTick sengaja jadi pemicu hitung ulang, bukan dipakai di dalam.
    [equipments, serviceLogs, outbounds, complaintAlertTasks, alertTick],
  )
  // Role terbatas hanya boleh membuka Complaint Board; jangan tampilkan alert
  // servis/pengiriman yang menuju menu khusus admin.
  const visibleAlerts = useMemo(
    () => (isAdminRole(userRole) ? alerts : alerts.filter((alert) => alert.view === 'tugas')),
    [alerts, userRole],
  )

  return (
    <DashboardLayout
      theme={theme}
      themePreference={themePreference}
      onToggleTheme={toggleTheme}
      activeView={activeView}
      onViewChange={handleViewChange}
      equipmentCounts={{ total: equipments.length, available: availableCount }}
      allowedViews={permittedViews}
      displayName={displayName}
      searchTerm={filters.search ?? ""}
      onSearchChange={handleSearchChange}
      searchPlaceholder={searchPlaceholder}
      searchItems={searchResults.items}
      searchCounts={searchResults.counts}
      onSearchSelect={handleViewChange}
      alerts={visibleAlerts}
      // Admin melihat semua kategori; role terbatas hanya alert komplain yang
      // memang boleh dibuka dari sidebar-nya.
      onSelectAlert={handleViewChange}
    >
      <div
        className={
          activeView === 'analisa'
            ? "mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col overflow-hidden px-3 py-4 sm:px-4 lg:px-5 lg:py-5"
            : "mx-auto flex w-full max-w-[1600px] flex-col space-y-4 px-3 py-4 sm:px-4 lg:px-5 lg:py-5"
        }
      >

        {/* SKR tetap memakai heading + subjudul; Cuaca memakai keduanya
            sekaligus breadcrumb; menu lain cukup breadcrumb. */}
        {activeView === 'skr' ? (
          <div className="shrink-0 pb-1">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              {headerInfo.skr.title}
              {/* Pintasan ke sub-app import CSV (subdomain) */}
              <a
                href="https://skr.transportbaganbatu.com"
                target="_blank"
                rel="noopener noreferrer"
                title="Buka halaman import data SKR"
                aria-label="Buka halaman import data SKR"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
              >
                <ArrowUpRight className="h-4 w-4" />
              </a>
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {headerInfo.skr.desc}
            </p>
          </div>
        ) : activeView === 'weather' ? (
          <div className="shrink-0 pb-1">
            <PageBreadcrumb items={breadcrumbTrail.weather} />
            <h1 className="mt-3 text-2xl font-semibold tracking-tight">
              {headerInfo.weather.title}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {headerInfo.weather.desc}
            </p>
          </div>
        ) : (
          <PageBreadcrumb items={breadcrumbTrail[activeView]} className="shrink-0 pb-1" />
        )}

        {/* Render Konten Sesuai View */}
        {activeView === 'dashboard' && (
          <>
            {/* Kita berikan data asli (equipments & histories) agar kalkulasi dashboard mencakup semua data tanpa terpengaruh search bar */}
            <DashboardView
              equipments={equipments}
              histories={histories}
              serviceLogs={serviceLogs}
              outbounds={outbounds}
              skrDetails={skrDetails}
              skrError={skrError}
              outboundError={outboundError}
              historyError={historyError}
              isLoading={isLoading}
              onNavigate={handleViewChange}
            />
          </>
        )}

        {(activeView === 'tugas' || activeView === 'review') && (
          // Kedua menu memakai sumber data dan form tindakan yang sama;
          // Review hanya mengganti tampilan papan menjadi rekap nopol.
          <TaskBoard
            search={filters.search ?? ''}
            viewMode={activeView === 'review' ? 'review' : 'board'}
            canDeleteAll={isAdminRole(userRole)}
          />
        )}

        {activeView === 'equipment' && (
          <EquipmentTable
            equipments={filteredEquipments}
            histories={histories}
            serviceLogs={serviceLogs}
            isLoading={isLoading}
            error={error}
            statusFilter={filters.status || 'all'}
            onStatusFilterChange={(next) =>
              setFilters((prev) => ({
                ...prev,
                status: next === 'all' ? undefined : next,
              }))
            }
          />
        )}

        {activeView === 'maintenance' && (
          <MaintenanceTable
            histories={filteredGlobalHistories}
            isLoading={isLoading}
          />
        )}

        {activeView === 'monitoring' && (
          <ServiceMonitoringTable
            equipments={filteredEquipments}
            serviceLogs={serviceLogs}
            isLoading={isLoading}
            statusFilter={filters.serviceStatus || 'all'}
            onStatusFilterChange={(next) =>
              setFilters((prev) => ({
                ...prev,
                serviceStatus: next === 'all' ? undefined : next,
              }))
            }
          />
        )}

        {activeView === 'skr' && (
          <SkrView
            details={filteredSkr}
            prevMonthRows={skrPrevMonth}
            equipmentByPlate={equipmentByPlate}
            customerById={customerById}
            isLoading={isLoading && skrError == null}
            error={skrError}
            dateFrom={skrRange.from}
            dateTo={skrRange.to}
            onDateRangeChange={handleSkrRangeChange}
            totalRows={skrDetails.length}
            bounds={skrBounds}
            usingView={skrUsesView}
            searchActive={!!debouncedSearch}
          />
        )}

        {activeView === 'pengiriman' && (
          <OutboundTable
            outbounds={filteredOutbounds}
            pendingOutbounds={filteredPendingOutbounds}
            isLoading={isLoading && outboundError == null}
            error={outboundError}
            dateFrom={outboundRange.from}
            dateTo={outboundRange.to}
            onDateRangeChange={handleOutboundRangeChange}
            isFetching={isOutboundFetching}
          />
        )}

        {activeView === 'ban' && (
          // Data ban tidak punya tabel sendiri: komponen membaca pemeriksaan
          // ban langsung, sedangkan equipments dari dashboard dipakai untuk
          // dropdown nopol + tipe kendaraan (4/6 roda) pada peta ban.
          <BanAnalysis
            equipments={equipments}
            isLoading={isLoading}
            error={error}
          />
        )}

        {activeView === 'weather' && (
          // Cuaca di-fetch langsung dari Open-Meteo oleh komponen (tanpa
          // backend) — tidak membebani query Supabase mana pun.
          <WeatherView />
        )}

        {activeView === 'traffic' && (
          // Lalu lintas di-fetch langsung oleh komponen (server-side) —
          // tidak membebani query Supabase mana pun.
          <TrafficView />
        )}

        {activeView === 'pre-arrival' && (
          <PreArrivalAdmin />
        )}

        {/* Tetap ter-mount saat pindah menu: pertanyaan yang belum dijawab
            tidak terputus, prosesnya lanjut di latar, dan jawabannya muncul
            begitu user kembali ke Analisa. Hanya tampilannya yang disembunyikan. */}
        {aiChatMounted && <AIChat activeView="analisa" active={activeView === 'analisa'} />}

        {activeView === 'about' && (
          <AboutView />
        )}

      </div>

    </DashboardLayout>
  )
}
