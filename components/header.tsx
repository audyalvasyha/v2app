"use client"

import Image from "next/image"
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Menu, Search, X } from "lucide-react"
import type { ThemePreference } from "@/hooks/use-theme"
import { KeyboardShortcutsDialog } from "./keyboard-shortcuts-dialog"
import { NotificationsBell } from "./notifications-bell"
import { ThemeToggle } from "./theme-toggle"
import type { AlertView, AppAlert } from "@/lib/alerts"
import { GlobalSearchDropdown, type GlobalSearchGroupCount, type GlobalSearchItem } from "./molecules/global-search-dropdown"
import type { View } from "@/components/templates/dashboard-layout"

interface HeaderProps {
  theme: "dark" | "light"
  themePreference: ThemePreference
  onToggleTheme: () => void
  /** Nilai pencarian global (kontrol dari DashboardContent) */
  searchTerm: string
  onSearchChange: (value: string) => void
  /** Teks hint placeholder search, mengikuti menu aktif */
  searchPlaceholder?: string
  /** Hasil pencarian lintas menu untuk dropdown */
  searchItems: GlobalSearchItem[]
  searchCounts: GlobalSearchGroupCount[]
  /** Item hasil dipilih → pindah ke menu tujuan */
  onSearchSelect: (view: View) => void
  /** Peringatan operasional untuk lonceng notifikasi */
  alerts?: AppAlert[]
  /** Klik notifikasi → buka menu sumbernya */
  onSelectAlert?: (view: AlertView) => void
  /** Buka drawer sidebar di layar kecil. */
  onOpenSidebar?: () => void
}

/**
 * Header hanya berisi branding + kontrol tampilan.
 *
 * Akun (email + tombol Keluar) tinggal di sidebar, dan dialog Export/Import
 * disembunyikan dari header. Komponen ExportImportDialog sengaja dibiarkan ada
 * di repo supaya gampang dipasang lagi kalau nanti diperlukan.
 */
export function Header({ theme, themePreference, onToggleTheme, searchTerm, onSearchChange, searchPlaceholder, searchItems, searchCounts, onSearchSelect, alerts = [], onSelectAlert, onOpenSidebar }: HeaderProps) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  return (
    <header className="sticky top-0 z-20 shrink-0 border-b border-border bg-background/90 backdrop-blur-md">
      <div className="flex h-14 items-center gap-1.5 px-2 sm:h-16 sm:gap-2 sm:px-4 lg:px-5">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          {onOpenSidebar && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onOpenSidebar}
              aria-label="Menu navigasi"
              className="h-8 w-8 shrink-0 sm:h-9 sm:w-9 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </Button>
          )}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <Image
              src="/icon.svg"
              alt="Logo Midaa"
              width={32}
              height={32}
              className="h-7 w-7 shrink-0 rounded-lg sm:h-8 sm:w-8"
              priority
            />
            <div className="min-w-0">
              <h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight sm:text-base">Midaa</h1>
              <p className="hidden text-[11px] text-muted-foreground sm:block">Transport Management System</p>
            </div>
          </div>
        </div>

        {/* Search global — bisa dipakai di semua menu, placeholder mengikuti menu aktif.
            Disembunyikan di layar sempit supaya header tidak meluber. */}
        <div className="flex min-w-0 flex-1 justify-end pr-1 sm:pr-4">
          <div className="relative hidden w-full max-w-sm md:block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 150)}
              placeholder={searchPlaceholder ?? "Cari data…"}
              className="h-9 rounded-full pl-9 pr-9"
            />
            {searchTerm && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSearchChange("")
                  setSearchOpen(false)
                }}
                aria-label="Bersihkan pencarian"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {/* Dropdown hasil pencarian lintas menu (command palette) */}
            <GlobalSearchDropdown
              open={searchOpen}
              hasQuery={searchTerm.trim().length > 0}
              items={searchItems}
              counts={searchCounts}
              onSelect={onSearchSelect}
              onClose={() => setSearchOpen(false)}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 sm:h-9 sm:w-9 md:hidden"
            onClick={() => setMobileSearchOpen(true)}
            aria-label="Cari data"
          >
            <Search className="h-4 w-4" />
          </Button>
          {onSelectAlert && <NotificationsBell alerts={alerts} onSelect={onSelectAlert} />}
          <div className="hidden sm:block">
            <ThemeToggle theme={theme} preference={themePreference} onToggle={onToggleTheme} />
          </div>
          <KeyboardShortcutsDialog />
        </div>
      </div>

      <Dialog
        open={mobileSearchOpen}
        onOpenChange={(open) => {
          setMobileSearchOpen(open)
          if (!open) setSearchOpen(false)
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="top-3 w-[calc(100%-1rem)] max-w-lg translate-y-0 gap-3 p-3"
        >
          <DialogHeader className="sr-only">
            <DialogTitle>Cari data</DialogTitle>
            <DialogDescription>
              Cari equipment, riwayat, SKR, pengiriman, dan komplain dari seluruh menu.
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={searchTerm}
                onChange={(e) => onSearchChange(e.target.value)}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => window.setTimeout(() => setSearchOpen(false), 150)}
                placeholder={searchPlaceholder ?? "Cari data…"}
                className="h-10 rounded-full pl-9 pr-10"
              />
              {searchTerm && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onSearchChange("")
                    setSearchOpen(false)
                  }}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              <GlobalSearchDropdown
                open={searchOpen && mobileSearchOpen}
                hasQuery={searchTerm.trim().length > 0}
                items={searchItems}
                counts={searchCounts}
                onSelect={(view) => {
                  onSearchSelect(view)
                  setMobileSearchOpen(false)
                  setSearchOpen(false)
                }}
                onClose={() => setSearchOpen(false)}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileSearchOpen(false)
                setSearchOpen(false)
              }}
              className="shrink-0 rounded-md px-1 py-2 text-sm font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Batal
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  )
}
