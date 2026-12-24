"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Button } from "@/components/ui/button";

const TABS = [
  { href: "/admin/leads", label: "Leads" },
  { href: "/admin/tickets", label: "Tickets" },
  { href: "/admin/nudges", label: "Nudges" },
  { href: "/admin/usage", label: "Usage" },
] as const;

/** Leads | Tickets | Nudges | Usage tabs. The admin routes are static, so usePathname needs no Suspense here. */
export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin sections" className="flex gap-1">
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Button
            key={tab.href}
            variant={active ? "secondary" : "ghost"}
            size="sm"
            nativeButton={false}
            render={<Link href={tab.href} aria-current={active ? "page" : undefined} />}
          >
            {tab.label}
          </Button>
        );
      })}
    </nav>
  );
}
