"use client";

import { Bot, CalendarDays, CreditCard, LayoutDashboard, LogOut, PhoneCall, Radio, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Logo } from "@/components/logo";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const nav = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/calls", label: "Calls", icon: PhoneCall },
  { href: "/live", label: "Live", icon: Radio },
  { href: "/appointments", label: "Appointments", icon: CalendarDays },
  { href: "/settings", label: "Settings", icon: Settings },
  { href: "/billing", label: "Billing", icon: CreditCard },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { me, logout } = useAuth();
  const minutes = me?.business.minutesBalance ?? 0;

  return (
    <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col border-r border-stone-200 bg-white">
      <div className="px-5 py-5">
        <Logo href="/dashboard" />
        <p className="mt-1 truncate text-xs text-stone-500">{me?.business.name}</p>
      </div>
      <nav className="flex-1 space-y-0.5 px-3">
        {nav.map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                active ? "bg-brand-50 font-medium text-brand-800" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="m-3 rounded-xl bg-stone-50 p-4">
        <p className="text-xs text-stone-500">Talk time left</p>
        <p className={cn("font-display text-2xl font-semibold", minutes < 10 ? "text-red-600" : "text-stone-900")}>
          {minutes} <span className="text-sm font-normal text-stone-500">min</span>
        </p>
        <Link href="/billing" className="text-xs font-medium text-brand-700 hover:underline">
          Top up
        </Link>
      </div>
      <button
        onClick={() => {
          logout();
          router.replace("/login");
        }}
        className="flex items-center gap-3 border-t border-stone-200 px-6 py-4 text-sm text-stone-500 hover:text-stone-900"
      >
        <LogOut className="h-4 w-4" /> Log out
      </button>
    </aside>
  );
}
