import { connection } from "next/server";
import { getSystemHealthSnapshot } from "@/lib/env";

export async function SystemReadinessTable() {
  await connection();
  const snapshot = getSystemHealthSnapshot();

  return (
    <section
      aria-labelledby="readiness-heading"
      className="border-t pt-6 pb-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            05 // RUNTIME READINESS
          </p>
          <h2
            id="readiness-heading"
            className="mt-1 text-xl font-semibold tracking-tight"
          >
            Live Environment & Service Checks
          </h2>
        </div>
        <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
          CHECKED {snapshot.checkedAt}
        </p>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
              <th scope="col" className="py-2.5 pr-4 font-medium">
                Subsystem
              </th>
              <th scope="col" className="py-2.5 pr-4 font-medium">
                Status
              </th>
              <th scope="col" className="py-2.5 font-medium">
                Evidence
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {snapshot.readiness.map((item) => (
              <tr key={item.id}>
                <td className="py-3 pr-4 font-medium whitespace-nowrap">
                  {item.label}
                </td>
                <td className="py-3 pr-4 font-mono-ledger text-xs whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 border px-2 py-0.5 rounded-[2px] uppercase tracking-wider">
                    <span
                      aria-hidden="true"
                      className={`inline-block h-2 w-2 rounded-[1px] ${
                        item.state === "configured"
                          ? "bg-[var(--ink)]"
                          : "border border-[var(--ink-muted)] hatch-unmeasured"
                      }`}
                    />
                    {item.state === "configured" ? "Configured" : "Not measured"}
                  </span>
                </td>
                <td className="py-3 font-mono-ledger text-xs text-[var(--ink-muted)]">
                  {item.detail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
