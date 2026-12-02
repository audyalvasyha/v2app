/** Helper fetch untuk panel admin Pre Arrival (client components). */

export function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  }
}

export async function readApiError(response: Response, fallback: string): Promise<string> {
  const json = (await response.json().catch(() => null)) as { error?: unknown } | null
  return typeof json?.error === "string" ? json.error : fallback
}

export function phoneLabel(phone: string | null): string {
  return phone ? `+${phone}` : "—"
}
