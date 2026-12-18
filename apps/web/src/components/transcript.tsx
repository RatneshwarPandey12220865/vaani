import { cn } from "@/lib/utils";

export interface Line {
  role: "caller" | "agent" | "human" | "system";
  text: string;
  interrupted?: boolean;
  partial?: boolean;
  at?: number;
}

const roleLabel: Record<Line["role"], string> = { caller: "Caller", agent: "AI agent", human: "Staff", system: "" };

export function Transcript({ lines, empty = "No conversation yet." }: { lines: Line[]; empty?: string }) {
  if (!lines.length) return <p className="py-8 text-center text-sm text-stone-400">{empty}</p>;
  return (
    <ul className="space-y-3">
      {lines.map((l, i) =>
        l.role === "system" ? (
          <li key={i} className="text-center text-xs italic text-stone-400">
            {l.text}
          </li>
        ) : (
          <li key={i} className={cn("flex flex-col", l.role === "caller" ? "items-start" : "items-end")}>
            <span className="mb-0.5 text-[11px] uppercase tracking-wide text-stone-400">
              {roleLabel[l.role]}
              {typeof l.at === "number" && ` · ${Math.floor(l.at / 60000)}:${String(Math.floor((l.at % 60000) / 1000)).padStart(2, "0")}`}
            </span>
            <span
              className={cn(
                "max-w-[85%] rounded-2xl px-4 py-2 text-sm",
                l.role === "caller" && "rounded-bl-sm bg-stone-100 text-stone-800",
                l.role === "agent" && "rounded-br-sm bg-brand-700 text-white",
                l.role === "human" && "rounded-br-sm bg-marigold-300 text-stone-900",
                l.partial && "opacity-60",
              )}
            >
              {l.text}
              {l.interrupted && <span className="ml-1 text-xs opacity-70">(interrupted)</span>}
            </span>
          </li>
        ),
      )}
    </ul>
  );
}
