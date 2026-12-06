// States.tsx — the three non-happy states every data view needs: loading, error, empty.
// role="status"/"alert" make screen readers announce them.
import { errorMessage } from "@/lib/api";

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p role="status" className="py-6 text-slate-500">
      {label}
    </p>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
    >
      {errorMessage(error)}
      {onRetry && (
        <button type="button" onClick={onRetry} className="ml-3 underline">
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-500">
      {children}
    </p>
  );
}
