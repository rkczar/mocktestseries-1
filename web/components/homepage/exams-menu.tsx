"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";
import type { ResolvedExamNav } from "@/lib/homepage-render";

/**
 * Header "Exams" menu built from the live exam list. A native <details>, so it
 * works by keyboard and without JavaScript; the effect only adds closing on an
 * outside click, Escape and navigation.
 */
export function ExamsMenu({ label, exams, allHref = "/exams" }: { label: string; exams: ResolvedExamNav[]; allHref?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = (e: Event) => {
      if (!el.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        el.open = false;
        el.querySelector("summary")?.focus();
        return;
      }
      if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details ref={ref} className="group relative">
      <summary className="flex cursor-pointer list-none items-center gap-1 whitespace-nowrap rounded-sm text-sm text-[var(--color-muted-foreground)] transition-colors marker:content-none hover:text-[var(--color-foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] group-open:text-[var(--color-foreground)]">
        {label}
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="absolute left-1/2 top-full z-50 mt-3 w-72 -translate-x-1/2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-card)] p-2 shadow-[var(--shadow-card)]">
        <ul className="flex flex-col" onClick={() => ref.current && (ref.current.open = false)}>
          {exams.map((exam) => (
            <li key={exam.hubHref}>
              <Link
                href={exam.hubHref}
                className="flex flex-col rounded-md px-3 py-2.5 transition-colors hover:bg-[var(--color-surface)] focus-visible:outline-2 focus-visible:outline-[var(--color-primary)]"
              >
                <span className="text-sm font-medium text-[var(--color-foreground)]">{exam.shortName}</span>
                <span className="text-xs text-[var(--color-muted-foreground)]">{exam.name}</span>
              </Link>
            </li>
          ))}
          <li className="mt-1 border-t border-[var(--color-border)] pt-1">
            <Link href={allHref} className="block rounded-md px-3 py-2.5 text-sm text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-surface)] hover:text-[var(--color-foreground)]">
              All exams
            </Link>
          </li>
        </ul>
      </div>
    </details>
  );
}
