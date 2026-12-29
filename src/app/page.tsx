"use client";

import React, { useState } from "react";
import {
  ChevronLeft,
  Coins,
  FileBarChart2,
  Landmark,
  ScrollText,
  User,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import {
  ApolloHomeOverview,
  type HomeShortcutTarget,
  type WorkspaceTabId,
} from "@/components/ApolloHomeOverview";
import { ApolloPositionsView } from "@/components/ApolloPositionsView";
import {
  ApolloBacktestView,
  type BacktestRequest,
} from "@/components/ApolloBacktestView";
import { ApolloLogsView } from "@/components/ApolloLogsView";
import { ExchangeApiHub } from "@/components/ExchangeApiHub";
import { ForwardTestSection } from "@/components/ForwardTestSection";
import { OperatorAccountPanel } from "@/components/OperatorAccountPanel";
import { PublicLandingPage } from "@/components/PublicLandingPage";
import { RealtimeBotScreener } from "@/components/RealtimeBotScreener";

type ActiveSubView =
  | null
  | HomeShortcutTarget
  | { type: "BACKTEST"; request: BacktestRequest };

const WORKSPACE_TABS: Array<{
  id: WorkspaceTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "HOME", label: "Home", icon: Landmark },
  { id: "SPOT", label: "Spot", icon: Coins },
  { id: "FUTURES", label: "Futures", icon: FileBarChart2 },
  { id: "LOGS", label: "Logs", icon: ScrollText },
  { id: "MINE", label: "Mine", icon: User },
];

const SUBVIEW_TITLES: Record<HomeShortcutTarget, string> = {
  EXCHANGES: "Exchanges (26 Venues)",
  API: "API Management",
  GAS: "Gas & 7x24 Cloud Server",
  PROFIT: "Profit & 10Y Analytics",
  RANKING: "Strategy Ranking (525 Models)",
  STRATEGY: "Bot Strategy Hub",
};

function ApolloDashboardContent({
  isPreview = false,
  initialTab = "HOME",
  initialFilter = "ALL",
  onExitPreview,
  onOpenLogin,
}: {
  isPreview?: boolean;
  initialTab?: WorkspaceTabId;
  initialFilter?: string;
  onExitPreview?: () => void;
  onOpenLogin?: () => void;
}) {
  const { user, neonHealth } = useAppContext();
  const [activeTab, setActiveTab] = useState<WorkspaceTabId>(initialTab);
  const [subView, setSubView] = useState<ActiveSubView>(null);
  const [posFilter, setPosFilter] = useState<string>(initialFilter);

  const handleSelectTab = (tab: WorkspaceTabId) => {
    setSubView(null);
    setPosFilter("ALL");
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleOpenShortcut = (target: HomeShortcutTarget) => {
    setSubView(target);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleOpenStrategyList = (marketType: "SPOT" | "FUTURES", filter: string) => {
    setSubView(null);
    setPosFilter(filter);
    setActiveTab(marketType);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleOpenBacktest = (request: BacktestRequest) => {
    setSubView({ type: "BACKTEST", request });
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const backtestReq = typeof subView === "object" && subView !== null && subView.type === "BACKTEST" ? subView.request : null;
  const shortcutView: HomeShortcutTarget | null = typeof subView === "string" ? subView : null;

  return (
    <div className="mx-auto max-w-7xl px-3 pt-4 pb-24 sm:px-6 md:pb-10">
      {/* Live Read-Only Preview Banner (Unauthenticated Visitors) */}
      {isPreview && (
        <div
          className="ledger-card mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
          style={{ borderColor: "var(--action-primary)" }}
        >
          <span className="font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
            LIVE PREVIEW MODE · Read-only live cloud data &amp; backtests. Sign in to save API keys or bots.
          </span>
          <div className="flex items-center gap-2">
            {onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="btn-secondary px-3 py-1 font-mono text-[11px]"
              >
                Back to Landing
              </button>
            )}
            {onOpenLogin && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="btn-primary px-3 py-1 font-mono text-[11px] font-bold"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      )}

      {/* Desktop ApolloBot 5-Tab Workspace Strip */}
      <div
        className="mb-5 hidden items-center justify-between gap-4 border-b pb-3 md:flex"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div className="flex items-center gap-1.5">
          {WORKSPACE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = subView === null && activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id)}
                className="inline-flex items-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: isActive ? "var(--action-primary)" : "var(--bg-surface)",
                  color: isActive ? "var(--on-action-primary)" : "var(--ink-secondary)",
                  border: isActive
                    ? "1px solid var(--action-primary)"
                    : "1px solid var(--border-hairline)",
                }}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
          {user?.username ?? "Preview Mode"} {"|"} Neon:{" "}
          {neonHealth.neonConnected ? `LIVE (${neonHealth.latencyMs ?? "-"}ms)` : "SYNC"} {"|"}{" "}
          7x24 Cloud &lt;= 1% CF {"|"} Vercel 0.000s
        </span>
      </div>

      {/* Sub-View Router (Quick Actions & Backtest) */}
      {subView !== null ? (
        backtestReq !== null ? (
          <ApolloBacktestView
            request={backtestReq}
            onBack={() => setSubView(null)}
            onStartBot={(req) => {
              setSubView(null);
              setPosFilter("ALL");
              setActiveTab(req.marketType);
            }}
          />
        ) : shortcutView !== null ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSubView(null)}
                aria-label="Back to previous tab"
                className="btn-secondary inline-flex h-8 w-8 items-center justify-center"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <h2 className="font-display text-lg font-bold">
                {SUBVIEW_TITLES[shortcutView]}
              </h2>
            </div>

            {(shortcutView === "EXCHANGES" || shortcutView === "API" || shortcutView === "STRATEGY") && (
              <ExchangeApiHub />
            )}
            {shortcutView === "GAS" && <ForwardTestSection liveTick={null} />}
            {(shortcutView === "PROFIT" || shortcutView === "RANKING") && <RealtimeBotScreener />}
          </div>
        ) : null
      ) : (
        <>
          {activeTab === "HOME" && (
            <ApolloHomeOverview
              onSelectTab={handleSelectTab}
              onOpenShortcut={handleOpenShortcut}
              onOpenStrategyList={handleOpenStrategyList}
              onOpenBacktest={handleOpenBacktest}
            />
          )}
          {activeTab === "SPOT" && (
            <ApolloPositionsView
              marketType="SPOT"
              initialFilter={posFilter}
              onOpenApiHub={() => handleOpenShortcut("API")}
              onOpenBacktest={handleOpenBacktest}
            />
          )}
          {activeTab === "FUTURES" && (
            <ApolloPositionsView
              marketType="FUTURES"
              initialFilter={posFilter}
              onOpenApiHub={() => handleOpenShortcut("API")}
              onOpenBacktest={handleOpenBacktest}
            />
          )}
          {activeTab === "LOGS" && <ApolloLogsView />}
          {activeTab === "MINE" && (
            <OperatorAccountPanel onOpenShortcut={handleOpenShortcut} />
          )}
        </>
      )}

      {/* Fixed Mobile Bottom 5-Tab Bar (Exact ApolloBot Home | Spot | Futures | Logs | Mine) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t backdrop-blur-md md:hidden"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 96%, transparent)",
          borderColor: "var(--border-hairline)",
        }}
      >
        {WORKSPACE_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = subView === null && activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectTab(tab.id)}
              className="flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors"
              style={{
                color: isActive ? "var(--action-primary)" : "var(--ink-muted)",
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function OverviewPage() {
  const { user, openLoginModal } = useAppContext();
  const [previewMode, setPreviewMode] = useState(false);
  const [previewInitialTab, setPreviewInitialTab] = useState<WorkspaceTabId>("HOME");
  const [previewInitialFilter, setPreviewInitialFilter] = useState<string>("ALL");

  if (user) {
    return <ApolloDashboardContent />;
  }

  if (previewMode) {
    return (
      <ApolloDashboardContent
        isPreview
        initialTab={previewInitialTab}
        initialFilter={previewInitialFilter}
        onExitPreview={() => setPreviewMode(false)}
        onOpenLogin={openLoginModal}
      />
    );
  }

  return (
    <PublicLandingPage
      onOpenLogin={openLoginModal}
      onEnterPreview={(tab = "HOME", filter = "ALL") => {
        setPreviewInitialTab(tab);
        setPreviewInitialFilter(filter);
        setPreviewMode(true);
        if (typeof window !== "undefined") {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }}
    />
  );
}
