export type LanguageCode = "en" | "id" | "ja";

export interface TranslationBundle {
  brandTagline: string;
  navOverview: string;
  navDesk: string;
  navScreener: string;
  navExchanges: string;
  navStrategies: string;
  navLedger: string;
  navArchitecture: string;
  guidedTour: string;
  takeOverLabel: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  heroPrimaryCta: string;
  heroSecondaryCta: string;
  telemetryHeading: string;
  telemetrySub: string;
  dashboardHeading: string;
  dashboardSub: string;
  runQuickScan: string;
  scanningNow: string;
  separationHeading: string;
  separationSub: string;
  metricLabels: {
    activeCandidates: string;
    challenged: string;
    rejected: string;
    awaitingApproval: string;
    openPositions: string;
    dailyPnl: string;
    remainingRisk: string;
    systemStatus: string;
  };
  deskTitle: string;
  deskSubtitle: string;
  ledgerTitle: string;
  ledgerSubtitle: string;
  archTitle: string;
  archSubtitle: string;
  footerNote: string;
}

export const TRANSLATIONS: Record<LanguageCode, TranslationBundle> = {
  en: {
    brandTagline: "Six-Agent Clearinghouse",
    navOverview: "Overview",
    navDesk: "Command Desk",
    navScreener: "Live Screener",
    navExchanges: "Exchange APIs",
    navStrategies: "1000 SOL Lab",
    navLedger: "Ledger & Devnet",
    navArchitecture: "Architecture",
    guidedTour: "Guided Tour",
    takeOverLabel: "Take Over Gate",
    heroEyebrow: "GROK_TRADING_DESK // PAPER DRY-RUN GOVERNANCE",
    heroTitle: "Six isolated agents. Five ways to say no. One append-only ledger.",
    heroSubtitle:
      "VetoDesk replaces reckless single-agent trading bots with a strict separation-of-powers clearinghouse. Every candidate moves sequentially from SCOUT through ANALYST, SKEPTIC, RISK, EXECUTOR, and LOGGER — and doing nothing is always a valid outcome.",
    heroPrimaryCta: "Open Command Desk",
    heroSecondaryCta: "60s Interactive Tour",
    telemetryHeading: "Live Multi-Venue Spot Telemetry",
    telemetrySub: "Real quotes verified across Coinbase Exchange, Kraken, and CoinGecko.",
    dashboardHeading: "Chief of Staff Executive Summary",
    dashboardSub: "Single consolidated desk status across all six agents and GROK_TRADING_DESK.",
    runQuickScan: "Run Live 6-Agent Scan",
    scanningNow: "Scanning Live Venues...",
    separationHeading: "Strict Separation of Powers",
    separationSub:
      "No agent may approve its own work, skip a pipeline gate, or alter an approved ticket.",
    metricLabels: {
      activeCandidates: "ACTIVE CANDIDATES",
      challenged: "CHALLENGED",
      rejected: "REJECTED",
      awaitingApproval: "AWAITING APPROVAL",
      openPositions: "OPEN POSITIONS",
      dailyPnl: "DAILY P&L",
      remainingRisk: "REMAINING RISK",
      systemStatus: "SYSTEM STATUS",
    },
    deskTitle: "Chief of Staff Command Desk",
    deskSubtitle:
      "Inspect live market dislocations, review SKEPTIC 9-point audits, and approve or veto RISK-sized paper tickets.",
    ledgerTitle: "GROK_TRADING_DESK & Solana Devnet Proof",
    ledgerSubtitle:
      "Timestamped workspace artifacts, append-only LOGGER history, and on-chain Devnet audit hash anchoring.",
    archTitle: "State Machine, Risk Invariants & Startup Brief",
    archSubtitle:
      "Adversarial architecture, separation-of-powers enforcement, and institutional governance dossier.",
    footerNote:
      "VetoDesk operates strictly in PAPER_DRY_RUN mode. Credentials, seeds, 2FA, and live orders require explicit Take Over authority.",
  },
  id: {
    brandTagline: "Kliring Enam Agen",
    navOverview: "Ringkasan",
    navDesk: "Meja Komando",
    navScreener: "Screener Bot",
    navExchanges: "API Bursa",
    navStrategies: "Lab 1000 SOL",
    navLedger: "Buku Besar & Devnet",
    navArchitecture: "Arsitektur",
    guidedTour: "Tur Panduan",
    takeOverLabel: "Gerbang Take Over",
    heroEyebrow: "GROK_TRADING_DESK // TATA KELOLA PAPER DRY-RUN",
    heroTitle: "Enam agen terpisah. Lima cara menolak. Satu buku besar permanen.",
    heroSubtitle:
      "VetoDesk menggantikan bot agen tunggal yang berisiko dengan sistem kliring pemisahan wewenang yang ketat. Setiap kandidat bergerak berurutan dari SCOUT ke ANALYST, SKEPTIC, RISK, EXECUTOR, dan LOGGER — dan tidak bertransaksi adalah hasil yang sah.",
    heroPrimaryCta: "Buka Meja Komando",
    heroSecondaryCta: "Tur Interaktif 60 Detik",
    telemetryHeading: "Telemetri Pasar Spot Multi-Bursa Langsung",
    telemetrySub: "Kutipan harga nyata terverifikasi dari Coinbase Exchange, Kraken, dan CoinGecko.",
    dashboardHeading: "Ringkasan Eksekutif Kepala Staf",
    dashboardSub: "Satu status konsolidasi untuk keenam agen dan folder GROK_TRADING_DESK.",
    runQuickScan: "Jalankan Scan 6-Agen Live",
    scanningNow: "Memindai Bursa Langsung...",
    separationHeading: "Pemisahan Wewenang Mutlak",
    separationSub:
      "Tidak ada agen yang boleh menyetujui kerjanya sendiri, melompati tahap, atau mengubah tiket.",
    metricLabels: {
      activeCandidates: "KANDIDAT AKTIF",
      challenged: "DITANTANG",
      rejected: "DITOLAK",
      awaitingApproval: "MENUNGGU PERSETUJUAN",
      openPositions: "POSISI TERBUKA",
      dailyPnl: "P&L HARIAN",
      remainingRisk: "SISA RISIKO",
      systemStatus: "STATUS SISTEM",
    },
    deskTitle: "Meja Komando Kepala Staf",
    deskSubtitle:
      "Tinjau dislokasi pasar langsung, audit 9 poin SKEPTIC, dan setujui atau veto tiket paper terukur RISK.",
    ledgerTitle: "GROK_TRADING_DESK & Bukti Solana Devnet",
    ledgerSubtitle:
      "Arsip ruang kerja berstempel waktu, riwayat LOGGER append-only, dan penjangkaran hash audit di Solana Devnet.",
    archTitle: "Mesin Status, Invarian Risiko & Dokumen Startup",
    archSubtitle:
      "Arsitektur adversarial, penegakan pemisahan wewenang, dan tata kelola institusional.",
    footerNote:
      "VetoDesk berjalan ketat dalam mode PAPER_DRY_RUN. Kredensial, seed, 2FA, dan order nyata wajib melalui Take Over.",
  },
  ja: {
    brandTagline: "6エージェント審査基盤",
    navOverview: "概要",
    navDesk: "コマンドデスク",
    navScreener: "ライブ監視",
    navExchanges: "取引所API",
    navStrategies: "1000 SOL検証",
    navLedger: "台帳とDevnet",
    navArchitecture: "設計仕様",
    guidedTour: "ガイドツアー",
    takeOverLabel: "Take Over ゲート",
    heroEyebrow: "GROK_TRADING_DESK // ペーパードライラン統制",
    heroTitle: "6つの独立エージェント。5段階の拒否権。改ざん不能な台帳。",
    heroSubtitle:
      "VetoDeskは単一エージェントの暴走を防ぐ厳格な権限分離型トレード審査システムです。候補はSCOUTからANALYST、SKEPTIC、RISK、EXECUTOR、LOGGERへ順次に進み、見送りも正当な判断として記録されます。",
    heroPrimaryCta: "コマンドデスクを開く",
    heroSecondaryCta: "60秒インタラクティブ案内",
    telemetryHeading: "マルチ取引所リアルタイム相場テレメトリ",
    telemetrySub: "Coinbase Exchange・Kraken・CoinGeckoから取得した実勢価格とスプレッド。",
    dashboardHeading: "チーフ・オブ・スタッフ統括ダッシュボード",
    dashboardSub: "6エージェントおよびGROK_TRADING_DESK全体の単一統合サマリー。",
    runQuickScan: "6エージェント・ライブスキャン実行",
    scanningNow: "取引所データを検証中...",
    separationHeading: "厳格な権限分離モデル",
    separationSub: "自己承認・工程スキップ・承認済みチケットの改変はシステムレベルで禁止されます。",
    metricLabels: {
      activeCandidates: "有効候補",
      challenged: "再検証要求",
      rejected: "却下済み",
      awaitingApproval: "承認待ち",
      openPositions: "保有ポジション",
      dailyPnl: "日次損益",
      remainingRisk: "残余リスク枠",
      systemStatus: "システム状態",
    },
    deskTitle: "チーフ・オブ・スタッフ コマンドデスク",
    deskSubtitle:
      "実勢市場の乖離スキャン、SKEPTICの9項目検証、RISK算出済みチケットの承認・拒否を実行します。",
    ledgerTitle: "GROK_TRADING_DESK と Solana Devnet 証明",
    ledgerSubtitle:
      "タイムスタンプ付き共有フォルダ、追記専用LOGGER履歴、Solana Devnet上の監査ハッシュ記録。",
    archTitle: "状態遷移・リスク不変条件・事業概要",
    archSubtitle: "敵対的検証アーキテクチャ、権限分離ルール、および運用ガバナンス仕様。",
    footerNote:
      "VetoDeskはPAPER_DRY_RUN専用で動作します。認証情報・署名・実注文にはTake Over承認が必須です。",
  },
};
