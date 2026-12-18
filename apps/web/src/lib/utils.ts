import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatDateTime(iso: string | number): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export const INTENT_LABELS: Record<string, string> = {
  booking: "Booking",
  reschedule: "Reschedule",
  cancellation: "Cancellation",
  pricing_inquiry: "Pricing",
  general_inquiry: "General",
  complaint: "Complaint",
  sales_lead: "Sales lead",
  spam: "Spam",
  other: "Other",
};
