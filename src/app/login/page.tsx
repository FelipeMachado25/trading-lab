import { signIn } from "@/auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="min-h-dvh flex items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6">
        <p className="font-mono text-[10px] tracking-[0.25em] text-accent">{process.env.NEXT_PUBLIC_BRAND || "T R A D I N G · L A B"}</p>
        <h1 className="mt-2 text-2xl font-semibold">Trading Lab</h1>
        <p className="mt-1 text-sm text-muted">Private access.</p>
        {error && (
          <p className="mt-4 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">
            This account has no access.
          </p>
        )}
        <form
          action={async () => {
            "use server";
            await signIn("github", { redirectTo: "/trading" });
          }}
        >
          <button type="submit" className="mt-6 w-full rounded-xl bg-accent px-4 py-3 font-mono text-sm font-bold text-black hover:brightness-95">
            Sign in with GitHub
          </button>
        </form>
      </div>
    </main>
  );
}
