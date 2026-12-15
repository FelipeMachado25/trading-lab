import { auth, signOut } from "@/auth";
import { Disclaimer } from "@/components/Disclaimer";
import { TradingLab } from "@/components/trading/TradingLab";
import { isLocalMode } from "@/lib/auth/mode";

export default async function TradingPage({ searchParams }: { searchParams: Promise<{ tab?: string; view?: string }> }) {
  const local = isLocalMode();
  const session = local ? null : await auth();
  const { tab, view } = await searchParams;
  return (
    <div className="min-h-dvh pb-16 md:pb-0">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 md:px-6">
        <div>
          <p className="font-mono text-[10px] tracking-[0.25em] text-accent">{process.env.NEXT_PUBLIC_BRAND || "T R A D I N G · L A B"}</p>
          <h1 className="text-lg font-semibold">Trading Lab</h1>
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          <Disclaimer />
          {!local && (
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/login" });
              }}
            >
              <button className="font-mono text-[11px] text-muted hover:text-foreground">
                Salir{session?.user?.name ? ` · ${session.user.name}` : ""}
              </button>
            </form>
          )}
        </div>
      </header>
      <TradingLab initialTab={tab} initialView={view} />
    </div>
  );
}
