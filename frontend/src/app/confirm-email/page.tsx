import Link from "next/link";

const LINK = "text-accent-foreground underline underline-offset-2";

// Where proxy.ts sends a signed-in visitor whose email is not confirmed yet and who opens the
// watchlist (ADR 0022). Anyone can register with an address they don't own, so alert emails wait
// for the link in that inbox. The data itself needs no account (ADR 0024).
export default function ConfirmEmailPage() {
  return (
    <main className="mx-auto w-full max-w-sm flex-1 space-y-4 px-4 py-10">
      <h1 className="text-2xl font-bold">Confirm your email first</h1>
      <p>
        We sent a link to your email address when you registered. Open it, then come back here and{" "}
        <Link href="/" className={LINK}>
          continue
        </Link>
        .
      </p>
      <p className="text-sm text-muted-foreground">
        Can&apos;t find it? Check your spam folder. The link works for 24 hours - if it has expired,{" "}
        <Link href="/register" className={LINK}>
          register again
        </Link>{" "}
        with the same address to get a new one.
      </p>
    </main>
  );
}
