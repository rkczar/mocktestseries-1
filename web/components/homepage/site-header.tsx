import Link from "next/link";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { TextSizeControl } from "@/components/theme/text-size-control";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "@/components/brand/BrandLogo";
import { GrowWithUsButton } from "./grow-with-us";
import { str, pairs } from "./content-helpers";
import { ExamsMenu } from "./exams-menu";
import type { ResolvedExamNav } from "@/lib/homepage-render";

export function SiteHeader({
  content,
  growWithUsEnabled = false,
  studentSignedIn = false,
  examNav = [],
}: {
  content: Record<string, unknown>;
  /** Live exam list (HEADER "examsMenu" on): the "/exams" nav item becomes an Exams menu, and Login moves to the top row on mobile. */
  examNav?: ResolvedExamNav[];
  growWithUsEnabled?: boolean;
  /** A signed-in student gets their dashboard instead of the login button. */
  studentSignedIn?: boolean;
}) {
  const navItems = pairs(content, "navItems");
  const loginHref = studentSignedIn ? "/student/dashboard" : str(content, "loginHref", "/login");
  const loginButtonText = studentSignedIn ? "My Dashboard" : str(content, "loginButtonText", "Login");
  const loginButtonVisible = content.loginButtonVisible !== false;
  const examsMenu = content.examsMenu === true && examNav.length > 0;
  // The Exams item leads the mobile row so it is never scrolled out of sight.
  // With the Exams menu on, mobile row items get 44px tap areas; Grow with Us stays in the footer only.
  const mobileTap = examsMenu ? " inline-flex min-h-11 items-center" : "";
  const mobileItems = examsMenu ? [...navItems.filter(([, h]) => h === "/exams"), ...navItems.filter(([, h]) => h !== "/exams")] : navItems;

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--color-border)] bg-[var(--color-background)]/90 backdrop-blur supports-[backdrop-filter]:bg-[var(--color-background)]/70">
      <div className="mx-auto flex h-[4.5rem] w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <BrandLogo size="lg" />

        {navItems.length > 0 ? (
          <nav className="hidden flex-1 items-center justify-center gap-7 lg:flex" aria-label="Primary">
            {navItems.map(([label, href]) =>
              examsMenu && href === "/exams" ? (
                <ExamsMenu key={href} label={label} exams={examNav} allHref={href} />
              ) : (
              <Link
                key={href}
                href={href}
                className="whitespace-nowrap text-sm text-[var(--color-muted-foreground)] transition-colors hover:text-[var(--color-foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary)] focus-visible:rounded-sm"
              >
                {label}
              </Link>
              )
            )}
          </nav>
        ) : (
          <span className="flex-1" />
        )}

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {growWithUsEnabled ? <GrowWithUsButton className="hidden sm:inline-flex" /> : null}
          <ThemeToggle />
          <TextSizeControl />
          {loginButtonVisible ? (
            <Button asChild size="sm" variant="secondary" className="hidden sm:inline-flex">
              <Link href={loginHref}>{loginButtonText}</Link>
            </Button>
          ) : null}
        </div>
      </div>

      {navItems.length > 0 || (growWithUsEnabled && !examsMenu) ? (
        <nav
          // With the Exams menu on, the short row wraps instead of hiding items off-screen.
          className={`flex items-center gap-4 border-t border-[var(--color-border)] px-4 py-2 sm:px-6 lg:hidden ${examsMenu ? "flex-wrap gap-y-1" : "overflow-x-auto"}`}
          aria-label="Primary"
        >
          {loginButtonVisible && examsMenu ? (
            <Link
              href={loginHref}
              className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-[var(--color-border)] px-3 text-sm font-semibold text-[var(--color-foreground)] sm:hidden"
            >
              {loginButtonText}
            </Link>
          ) : null}
          {mobileItems.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              className={`shrink-0 text-sm font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]${mobileTap}`}
            >
              {label}
            </Link>
          ))}
          {growWithUsEnabled && !examsMenu ? <GrowWithUsButton variant="ghost" className="shrink-0 sm:hidden" /> : null}
          {loginButtonVisible && !examsMenu ? (
            <Link href={loginHref} className="shrink-0 text-sm font-semibold text-[var(--color-primary)] sm:hidden">
              {loginButtonText}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </header>
  );
}
