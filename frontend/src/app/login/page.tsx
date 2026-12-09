import Link from "next/link";

import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { safeNext } from "@/lib/access";
import { loginAction } from "@/lib/auth-actions";

const ERROR_MESSAGES: Record<string, string> = {
  // The exact wording AuthController returns for both a wrong password and an unknown email -
  // repeated here rather than reworded, so the two paths stay indistinguishable end to end.
  invalid: "Email or password is not correct.",
  unavailable: "Login is unavailable right now. Please try again soon.",
  // "Continue with Google" (ADR 0025)
  google: "Google sign-in did not work. Please try again.",
  "google-cancelled": "Google sign-in was cancelled. You can try again, or use your email below.",
  "google-unavailable": "Google sign-in is not available right now. Please use your email below.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const error = firstValue(params.error);
  // Where proxy.ts stopped this visitor, so logging in takes them straight back there.
  const next = safeNext(firstValue(params.next));

  return (
    <main className="mx-auto w-full max-w-sm flex-1 space-y-6 px-4 py-10">
      <h1 className="text-2xl font-bold">Log in</h1>

      {error && <p role="status">{ERROR_MESSAGES[error] ?? ERROR_MESSAGES.invalid}</p>}

      {/* Only when the site has a Google client (ADR 0025): otherwise it would lead nowhere. */}
      {process.env.GOOGLE_CLIENT_ID && (
        <>
          <GoogleButton next={next} />
          <OrDivider />
        </>
      )}

      <form action={loginAction} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1">
          <label htmlFor="email" className="text-sm font-medium">
            Email
          </label>
          <Input
            id="email"
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="password" className="text-sm font-medium">
            Password
          </label>
          <PasswordInput
            id="password"
            name="password"
            required
            maxLength={200}
            autoComplete="current-password"
          />
        </div>
        <Button type="submit" className="w-full">
          Log in
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        No account yet?{" "}
        <Link href="/register" className="text-accent-foreground underline underline-offset-2">
          Register
        </Link>
      </p>
    </main>
  );
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
