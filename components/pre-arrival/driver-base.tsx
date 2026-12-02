"use client"

import { createContext, useContext, type ReactNode } from "react"

const DriverBaseContext = createContext("/driver")

/**
 * Base path driver:
 *   driver.transportbaganbatu.com / driver.localhost → "" (root subdomain)
 *   localhost:3000 / domain utama                   → "/driver"
 *
 * Nilai ditentukan server dari header Host supaya link tidak berubah setelah
 * hydration.
 */
export function DriverBaseProvider({ base, children }: { base: string; children: ReactNode }) {
  return <DriverBaseContext.Provider value={base}>{children}</DriverBaseContext.Provider>
}

export function useDriverBase(): string {
  return useContext(DriverBaseContext)
}
