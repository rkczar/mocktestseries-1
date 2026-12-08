import Link from "next/link";
import { cn } from "@/lib/utils";

/** Compact exam pills shared by the Dashboard header (client switch) and Test Series (?exam= links). */
export function examTabClass(active: boolean) {
  return cn(
    "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)]",
    active
      ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-white"
      : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
  );
}

/** Wraps on desktop; scrolls horizontally on mobile instead of overflowing the viewport. */
export function ExamTabList({ children, label = "Select exam", className }: { children: React.ReactNode; label?: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("-mx-4 flex max-w-[100vw] gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0", className)}>
      {children}
    </div>
  );
}

export function ExamTabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={examTabClass(active)} scroll={false}>
      {children}
    </Link>
  );
}
