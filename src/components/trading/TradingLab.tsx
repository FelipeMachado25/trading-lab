"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AgentTab } from "./AgentTab";
import { AgentChatProvider } from "./agentChat";
import { BacktestMarksProvider } from "./backtestMarks";
import { JournalTab } from "./JournalTab";
import { LabTab } from "./LabTab";
import { MarketTab } from "./MarketTab";
import { PortfolioTab } from "./PortfolioTab";
import { PaperProvider } from "./paper";

const TABS = [
  { id: "market", label: "Market" },
  { id: "portfolio", label: "Portfolio" },
  { id: "lab", label: "Lab" },
  { id: "journal", label: "Journal" },
  { id: "agent", label: "Agent" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const AUTO_REFRESH_MS = 60_000;

export function TradingLab({ initialTab, initialView }: { initialTab?: string; initialView?: string } = {}) {
  // Deep link: /trading?tab=agent opens that tab (used by the JARVIS desktop app).
  const [tab, setTab] = useState<TabId>(() => (TABS.some((x) => x.id === initialTab) ? (initialTab as TabId) : "market"));
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshedAt, setRefreshedAt] = useState(() => new Date());

  const lastRefresh = useRef(0);
  const refresh = useCallback(() => {
    lastRefresh.current = Date.now();
    setRefreshKey((k) => k + 1);
    setRefreshedAt(new Date());
  }, []);

  // Optional auto refresh, only while the tab is visible (spec rule 2).
  // Coming back to a tab that has been hidden refreshes at once instead of showing old prices for a minute.
  useEffect(() => {
    lastRefresh.current = Date.now();
    let id: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (!id) id = setInterval(refresh, AUTO_REFRESH_MS); };
    const stop = () => { if (id) { clearInterval(id); id = null; } };
    const onVis = () => {
      if (document.visibilityState !== "visible") return stop();
      if (Date.now() - lastRefresh.current >= AUTO_REFRESH_MS) refresh();
      start();
    };
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => { stop(); document.removeEventListener("visibilitychange", onVis); };
  }, [refresh]);

  const time = refreshedAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

  return (
    <AgentChatProvider>
    <BacktestMarksProvider>
    <PaperProvider refreshKey={refreshKey}>
      <nav className="hidden items-center gap-1 border-b border-border px-6 md:flex">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`-mb-px border-b-2 px-3 py-2 font-mono text-xs ${t.id === tab ? "border-accent text-foreground" : "border-transparent text-muted hover:text-[#bdbdbd]"}`}>
            {t.label}
          </button>
        ))}
        <button onClick={refresh} className="ml-auto py-2 font-mono text-[11px] text-muted hover:text-accent" title="Refresh">
          ⟳ {time}
        </button>
      </nav>

      <div className="flex justify-end px-4 pt-3 md:hidden">
        <button onClick={refresh} className="font-mono text-[11px] text-muted">⟳ Refresh · {time}</button>
      </div>

      <main className="px-3 py-3 md:px-6 md:py-5">
        {tab === "market" ? (
          <MarketTab refreshKey={refreshKey} onAskAgent={() => setTab("agent")} />
        ) : tab === "portfolio" ? (
          <PortfolioTab initialView={initialView} />
        ) : tab === "lab" ? (
          <LabTab onShowOnChart={() => setTab("market")} onAskAgent={() => setTab("agent")} />
        ) : tab === "journal" ? (
          <JournalTab />
        ) : (
          <AgentTab />
        )}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 flex border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`flex-1 py-3 text-center font-mono text-[10px] ${t.id === tab ? "text-accent" : "text-muted"}`}>
            {t.label}
          </button>
        ))}
      </nav>
    </PaperProvider>
    </BacktestMarksProvider>
    </AgentChatProvider>
  );
}
