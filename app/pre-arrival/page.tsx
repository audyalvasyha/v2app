import { AuthGate } from "@/components/auth-gate"
import { PreArrivalAdmin } from "@/components/pre-arrival/admin-pre-arrival"

export default function PreArrivalPage() {
  return (
    <AuthGate>
      <PreArrivalAdmin />
    </AuthGate>
  )
}
