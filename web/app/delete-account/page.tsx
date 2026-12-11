import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/homepage/public-page-shell";
import { Card, CardContent, CardHeader, CardDescription } from "@/components/ui/card";
import { BRAND_NAME } from "@/lib/brand";
import { getSiteUrl } from "@/lib/site-url";
import { LegalSupportFooter } from "@/app/contact/support-details";

/**
 * Public account-deletion instructions (Google Play "Delete account URL"). Readable without signing in.
 * Describes only the existing flow: the website profile dialog and the app's Profile → Delete account both
 * file a DeletionRequest; an admin approves it in lib/student-lifecycle.ts#approveStudentDeletion.
 * Keep this text in step with that function and the website's "Request Account Deletion" dialog.
 */
export async function generateMetadata(): Promise<Metadata> {
  const siteUrl = await getSiteUrl();
  return {
    title: `Delete your account — ${BRAND_NAME}`,
    description: `How to request deletion of your ${BRAND_NAME} account and what happens to your data.`,
    alternates: { canonical: `${siteUrl}/delete-account` },
  };
}

const h2 = "text-lg font-semibold text-[var(--color-foreground)]";
const p = "text-sm leading-6 text-[var(--color-foreground)]";
const ul = "list-disc space-y-1 pl-5 text-sm leading-6 text-[var(--color-foreground)]";

export default function DeleteAccountPage() {
  return (
    <PublicPageShell>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
        <Card>
          <CardHeader>
            <h1 className="text-2xl font-semibold text-[var(--color-foreground)]">Delete your {BRAND_NAME} account</h1>
            <CardDescription>
              The {BRAND_NAME} website and the MockTestSeries Android app (Google Play), operated by OSRR PRIVATE LIMITED, use the same
              account. Deleting it removes it from both.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <section className="flex flex-col gap-2">
              <h2 className={h2}>How to request deletion</h2>
              <p className={p}>
                <strong>In the Android app:</strong> open the Profile tab, tap <em>Delete account</em>, type DELETE and
                tap <em>Request account deletion</em>.
              </p>
              <p className={p}>
                <strong>On the website:</strong> sign in, open your Profile, choose <em>Delete Account</em>, add a
                reason if you wish (optional) and tap <em>Submit Request</em>.
              </p>
              <p className={p}>
                <strong>If you cannot sign in:</strong> email{" "}
                <a href="mailto:support@mocktestseries.in?subject=Account%20deletion%20request" className="underline">
                  support@mocktestseries.in
                </a>{" "}
                or use the{" "}
                <Link href="/contact" className="underline">
                  Contact Us
                </Link>{" "}
                page (https://mocktestseries.in/contact) from the email address or mobile number registered on your account, and include your Student ID if
                you know it. We may ask you to confirm that the account is yours before filing the request.
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <h2 className={h2}>What happens next</h2>
              <ul className={ul}>
                <li>An administrator reviews your request. You can keep using your account while it is pending.</li>
                <li>
                  Once approved, you are signed out on every device and your account can no longer be used. Your name,
                  email address, mobile number, password, Google sign-in link, profile photo and bio are removed from the
                  account.
                </li>
                <li>
                  You can sign up again later, but as a new account without your old tests or purchases.
                </li>
              </ul>
            </section>

            <section className="flex flex-col gap-2">
              <h2 className={h2}>What we keep</h2>
              <ul className={ul}>
                <li>
                  A limited record of the deletion (your name, Student ID, email, phone and the reason you give), for
                  security, fraud prevention and audit, for as long as needed for these purposes.
                </li>
                <li>
                  Past test attempts stay with the closed, anonymised account for exam statistics. Order, payment,
                  refund and invoice records are kept for accounting, tax and legal requirements and to resolve disputes.
                </li>
                <li>Security logs, and backups for a limited period, as described in our Privacy Policy.</li>
                <li>Your password and login codes are never kept.</li>
              </ul>
              <p className={p}>
                See the{" "}
                <Link href="/privacy" className="underline">
                  Privacy Policy
                </Link>{" "}
                for details.
              </p>
            </section>

            <LegalSupportFooter />
          </CardContent>
        </Card>
      </div>
    </PublicPageShell>
  );
}
