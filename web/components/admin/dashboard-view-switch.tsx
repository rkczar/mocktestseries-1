import Link from "next/link";
import { cn } from "@/lib/utils";

/** Admin Dashboard top selector: Website (/admin, unchanged) | Mobile App (/admin/mobile-app). Server-rendered links. */
export function DashboardViewSwitch({ active }: { active: "website" | "mobile" }) {
  const tab = (key: "website" | "mobile", href: string, label: string) => (
    <Link
      href={href}
      aria-current={active === key ? "page" : undefined}
      className={cn(
        "rounded-md px-3 py-1.5 text-sm font-medium",
        active === key
          ? "bg-[var(--color-background)] text-[var(--color-foreground)] shadow-sm"
          : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Dashboard view" className="inline-flex w-fit gap-1 rounded-lg bg-[var(--color-muted)] p-1">
      {tab("website", "/admin", "Website")}
      {tab("mobile", "/admin/mobile-app", "Mobile App")}
    </nav>
  );
}
