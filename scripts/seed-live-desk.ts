import fs from "node:fs";
import path from "node:path";
import { runLiveDeskScan } from "../src/lib/desk/orchestrator";
import { getDeskRoot, listWorkspaceIndex } from "../src/lib/desk/storage";
import { fetchSolanaDevnetTelemetry } from "../src/lib/solana/devnet";

async function main() {
  const root = getDeskRoot();
  const auditDir = path.join(root, "AUDIT_LOG");
  const existingAudits = fs.existsSync(auditDir)
    ? fs.readdirSync(auditDir).filter((f) => f.endsWith(".json"))
    : [];

  if (existingAudits.length > 0) {
    console.log(`GROK_TRADING_DESK already seeded with ${existingAudits.length} audit record(s).`);
  } else {
    console.log("Running live 6-agent scan across Coinbase, Kraken, and CoinGecko...");
    const result = await runLiveDeskScan();
    console.log("Scan summary:", JSON.stringify(result.dashboard.summary, null, 2));
    console.log(`Traces recorded: ${result.traces.length}`);
  }

  const devnet = await fetchSolanaDevnetTelemetry();
  console.log("Solana Devnet:", JSON.stringify({ healthy: devnet.healthy, slot: devnet.slot, epoch: devnet.epoch }));
  console.log("Workspace Index:", JSON.stringify(listWorkspaceIndex(), null, 2));
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

