"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileJson,
  FolderOpen,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useAppContext } from "@/components/AppContext";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";
import { apiUrl } from "@/lib/api-client";
import { formatUtcTimestamp } from "@/lib/format";
import { AuditRecord, DeskDashboard, WorkspaceFolder } from "@/lib/desk/types";
import { SolanaDevnetTelemetry } from "@/lib/solana/devnet";

const FOLDERS: WorkspaceFolder[] = [
  "INBOX",
  "RESEARCH",
  "TICKETS",
  "REJECTED",
  "POSITIONS",
  "AUDIT_LOG",
  "DAILY_REPORTS",
];

interface SolanaWindowProvider {
  isPhantom?: boolean;
  publicKey?: { toString: () => string };
  connect: () => Promise<{ publicKey: { toString: () => string } }>;
}

function LedgerPageInner() {
  const { t, openTakeOver } = useAppContext();
  const [dashboard, setDashboard] = useState<DeskDashboard | null>(null);
  const [workspaceIndex, setWorkspaceIndex] = useState<Record<WorkspaceFolder, string[]> | null>(
    null
  );
  const [selectedFolder, setSelectedFolder] = useState<WorkspaceFolder>("AUDIT_LOG");
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<unknown>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [devnet, setDevnet] = useState<SolanaDevnetTelemetry | null>(null);
  const [selectedAudit, setSelectedAudit] = useState<AuditRecord | null>(null);
  const [memoPayload, setMemoPayload] = useState<{
    programId: string;
    memoText: string;
    explorerDevnetClusterUrl: string;
  } | null>(null);
  const [walletPubkey, setWalletPubkey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [stateRes, solRes] = await Promise.all([
        fetch(apiUrl("/api/desk/state"), { cache: "no-store" }),
        fetch(apiUrl("/api/solana/devnet"), { cache: "no-store" }),
      ]);
      const stateJson = await stateRes.json();
      const solJson = await solRes.json();
      if (stateRes.ok) {
        setDashboard(stateJson.dashboard);
        setWorkspaceIndex(stateJson.workspaceIndex);
        const firstAudit = stateJson.dashboard?.auditLog?.[0] ?? null;
        if (firstAudit) {
          setSelectedAudit((prev) => prev ?? firstAudit);
        }
      }
      if (solRes.ok) {
        setDevnet(solJson.telemetry);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedAudit) return;
    fetch(
      apiUrl(
        `/api/solana/devnet?auditId=${encodeURIComponent(selectedAudit.id)}&hash=${encodeURIComponent(
          selectedAudit.entryHash
        )}`
      ),
      { cache: "no-store" }
    )
      .then((r) => r.json())
      .then((json) => {
        if (json.memo) setMemoPayload(json.memo);
        if (json.telemetry) setDevnet(json.telemetry);
      })
      .catch(() => {});
  }, [selectedAudit]);

  const openWorkspaceFile = async (folder: WorkspaceFolder, file: string) => {
    setSelectedFolder(folder);
    setSelectedFile(file);
    try {
      const res = await fetch(
        apiUrl(
          `/api/desk/workspace?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(file)}`
        ),
        { cache: "no-store" }
      );
      const json = await res.json();
      setFileContent(json.content ?? json);
    } catch {
      setFileContent({ error: "Failed to read workspace file" });
    }
  };

  const handleConnectDevnetWallet = async () => {
    const sol = (window as unknown as { solana?: SolanaWindowProvider }).solana;
    if (!sol) {
      openTakeOver("Solana Browser Wallet (Phantom/Solflare) Not Detected");
      return;
    }
    try {
      const resp = await sol.connect();
      setWalletPubkey(resp.publicKey.toString());
    } catch {
      openTakeOver("Operator Wallet Connection Cancelled or Requires Take Over");
    }
  };

  const exportAuditJson = () => {
    if (!dashboard) return;
    const blob = new Blob([JSON.stringify(dashboard.auditLog, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vetodesk-audit-log.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportAuditCsv = () => {
    if (!dashboard) return;
    const headers = [
      "id",
      "timestamp",
      "asset",
      "eventType",
      "approvalStatus",
      "executionResult",
      "finalOutcome",
      "entryHash",
    ];
    const rows = dashboard.auditLog.map((r) =>
      [
        r.id,
        r.timestamp,
        r.asset,
        r.eventType,
        r.approvalStatus,
        r.executionResult,
        r.finalOutcome,
        r.entryHash,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vetodesk-audit-log.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredAudit = (dashboard?.auditLog ?? []).filter((rec) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      rec.asset.toLowerCase().includes(q) ||
      rec.eventType.toLowerCase().includes(q) ||
      rec.finalOutcome.toLowerCase().includes(q) ||
      rec.originalSignal.toLowerCase().includes(q) ||
      rec.entryHash.toLowerCase().includes(q)
    );
  });

  const folderFiles = workspaceIndex?.[selectedFolder] ?? [];

  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6" style={{ borderColor: "var(--border-hairline)" }}>
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-widest" style={{ color: "var(--action-primary)" }}>
            APPEND-ONLY AUDIT &amp; ON-CHAIN TELEMETRY
          </p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{t.ledgerTitle}</h1>
          <p className="mt-1 max-w-2xl text-sm" style={{ color: "var(--ink-secondary)" }}>
            {t.ledgerSubtitle}
          </p>
        </div>

        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="btn-secondary inline-flex items-center gap-2 px-3.5 py-2 font-mono text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Sync Ledger &amp; Devnet</span>
        </button>
      </div>

      {/* Solana Devnet Live Telemetry & Audit Hash Anchor */}
      <section className="mt-6 ledger-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4" style={{ color: "var(--data-cleared)" }} />
              <h2 className="text-base font-bold">Solana Devnet Audit Hash Verifier</h2>
              <span
                className="rounded px-2 py-0.5 font-mono text-[10px] font-bold"
                style={{
                  backgroundColor: devnet?.healthy
                    ? "var(--data-cleared-bg)"
                    : "var(--data-rejected-bg)",
                  color: devnet?.healthy ? "var(--data-cleared)" : "var(--data-rejected)",
                }}
              >
                {devnet?.healthy ? "DEVNET LIVE" : "CHECKING RPC"}
              </span>
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--ink-secondary)" }}>
              Every LOGGER record generates a deterministic SHA-256 hash anchorable on Solana Devnet via SPL Memo (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) without storing any keys or seeds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConnectDevnetWallet}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {walletPubkey
                  ? `${walletPubkey.slice(0, 4)}...${walletPubkey.slice(-4)}`
                  : "Connect Devnet Wallet"}
              </span>
            </button>
            <a
              href="https://explorer.solana.com/?cluster=devnet"
              target="_blank"
              rel="noreferrer"
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              <span>Solana Explorer</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
          <div className="ledger-sunken p-3">
            <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
              DEVNET SLOT
            </span>
            <span className="font-bold tabular-nums">
              {devnet?.slot ? devnet.slot.toLocaleString("en-US") : "-"}
            </span>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
              EPOCH / CORE
            </span>
            <span className="font-bold tabular-nums">
              {devnet?.epoch ?? "-"} · v{devnet?.solanaCoreVersion ?? "-"}
            </span>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
              RPC LATENCY
            </span>
            <span className="font-bold tabular-nums">
              {devnet ? `${devnet.latencyMs} ms` : "-"}
            </span>
          </div>
          <div className="ledger-sunken p-3">
            <span className="block text-[10px]" style={{ color: "var(--ink-muted)" }}>
              LATEST BLOCKHASH
            </span>
            <span className="block truncate font-bold">
              {devnet?.latestBlockhash ?? "-"}
            </span>
          </div>
        </div>

        {memoPayload && selectedAudit && (
          <div className="ledger-sunken mt-4 p-3 font-mono text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold" style={{ color: "var(--data-cleared)" }}>
                Active Memo Payload ({selectedAudit.id})
              </span>
              <span style={{ color: "var(--ink-muted)" }}>Program: {memoPayload.programId}</span>
            </div>
            <p className="mt-1 break-all">{memoPayload.memoText}</p>
          </div>
        )}
      </section>

      {/* 7-Folder GROK_TRADING_DESK Workspace Explorer */}
      <section className="mt-8">
        <h2 className="text-lg font-bold">GROK_TRADING_DESK Workspace Explorer (7 Folders)</h2>
        <div className="mt-3 grid gap-4 lg:grid-cols-12">
          <div className="ledger-card p-3 lg:col-span-4">
            <div className="flex flex-wrap gap-1.5 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
              {FOLDERS.map((folder) => {
                const count = workspaceIndex?.[folder]?.length ?? 0;
                const active = folder === selectedFolder;
                return (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => {
                      setSelectedFolder(folder);
                      setSelectedFile(null);
                      setFileContent(null);
                    }}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] font-semibold"
                    style={{
                      backgroundColor: active ? "var(--action-primary)" : "var(--bg-sunken)",
                      color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                    }}
                  >
                    <FolderOpen className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {folder} ({count})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {folderFiles.length === 0 ? (
                <p className="p-3 font-mono text-xs" style={{ color: "var(--ink-muted)" }}>
                  No timestamped JSON artifacts in {selectedFolder}/ yet.
                </p>
              ) : (
                folderFiles.map((file) => (
                  <button
                    key={file}
                    type="button"
                    onClick={() => openWorkspaceFile(selectedFolder, file)}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left font-mono text-[11px] hover:bg-[var(--bg-sunken)]"
                    style={{
                      backgroundColor:
                        selectedFile === file ? "var(--bg-sunken)" : "transparent",
                    }}
                  >
                    <FileJson className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--data-telemetry)" }} />
                    <span className="truncate">{file}</span>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="ledger-card p-4 lg:col-span-8">
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-hairline)" }}>
              <span className="font-mono text-xs font-bold">
                {selectedFile ? `${selectedFolder}/${selectedFile}` : "Select a timestamped artifact"}
              </span>
              <span className="font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Read-only · Secret-sanitized
              </span>
            </div>
            <pre className="mt-3 max-h-80 overflow-auto rounded p-3 font-mono text-[11px] leading-relaxed" style={{ backgroundColor: "var(--bg-sunken)" }}>
              {fileContent
                ? JSON.stringify(fileContent, null, 2)
                : "Click any timestamped JSON file on the left to inspect raw SCOUT, ANALYST, SKEPTIC, RISK, EXECUTOR, or LOGGER evidence."}
            </pre>
          </div>
        </div>
      </section>

      {/* Append-Only LOGGER Forensic Table */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Append-Only LOGGER Audit Trail</h2>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              All 10 mandatory audit fields persisted permanently. Click a row to build its Solana Devnet Memo proof.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5"
                style={{ color: "var(--ink-muted)" }}
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter asset, event, hash..."
                aria-label="Filter audit log"
                className="rounded border py-1.5 pl-8 pr-3 font-mono text-xs"
                style={{
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-strong)",
                }}
              />
            </div>
            <button
              type="button"
              onClick={exportAuditCsv}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={exportAuditJson}
              className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 font-mono text-xs"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>JSON</span>
            </button>
          </div>
        </div>

        <div className="mt-3 space-y-2.5">
          {filteredAudit.length === 0 ? (
            <div className="ledger-card p-6 text-center text-xs" style={{ color: "var(--ink-muted)" }}>
              No audit records match the current filter.
            </div>
          ) : (
            filteredAudit.map((rec) => {
              const isSelected = selectedAudit?.id === rec.id;
              return (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => setSelectedAudit(rec)}
                  className="ledger-card block w-full p-4 text-left transition-colors"
                  style={{
                    borderColor: isSelected ? "var(--action-primary)" : "var(--border-hairline)",
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4" style={{ color: "var(--data-telemetry)" }} />
                      <span className="font-mono text-xs font-bold">
                        {rec.asset} · {rec.eventType}
                      </span>
                      <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ backgroundColor: "var(--bg-sunken)" }}>
                        {rec.finalOutcome}
                      </span>
                    </div>
                    <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      {formatUtcTimestamp(rec.timestamp)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs" style={{ color: "var(--ink-secondary)" }}>
                    <strong>Signal:</strong> {rec.originalSignal}
                  </p>
                  <div className="mt-2 grid gap-2 font-mono text-[11px] sm:grid-cols-3" style={{ color: "var(--ink-muted)" }}>
                    <span>Approval: {rec.approvalStatus}</span>
                    <span>Exec: {rec.executionResult}</span>
                    <span className="truncate">SHA-256: {rec.entryHash}</span>
                  </div>
                  <p className="mt-1.5 text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                    <CheckCircle2 className="mr-1 inline h-3 w-3" style={{ color: "var(--data-cleared)" }} />
                    <strong>Next-Time Blocker:</strong> {rec.whatShouldBlockNextTime}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}



export default function LedgerPage() {
  return (
    <OperatorLoginGate>
      <LedgerPageInner />
    </OperatorLoginGate>
  );
}
