import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function loadEsbuild() {
  try {
    return require("esbuild");
  } catch {
    const pnpmDir = path.join(process.cwd(), "node_modules", ".pnpm");
    const entry = fs.readdirSync(pnpmDir).find((d) => d.startsWith("esbuild@"));
    if (!entry) throw new Error("esbuild not found in node_modules/.pnpm");
    return require(path.join(pnpmDir, entry, "node_modules", "esbuild"));
  }
}
const esbuild = loadEsbuild();

const ROOT = process.cwd();
const WORKER_ENTRY = path.join(ROOT, "cloudflare-worker", "src", "index.ts");
const WORKER_OUT = path.join(ROOT, "cloudflare-worker", "dist", "index.js");
const WORKER_NAME = "vetodesk-edge";
const KV_TITLE = "VETODESK_DESK_KV";

function parseEnvFile(filePath) {
  const map = {};
  if (!fs.existsSync(filePath)) return map;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (m) map[m[1]] = m[2].trim();
  }
  return map;
}

async function cfApi(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok || json?.success === false) {
    throw new Error(`CF API ${res.status}: ${JSON.stringify(json?.errors ?? json?.raw ?? text)}`);
  }
  return json;
}

async function main() {
  const cfEnv = parseEnvFile("E:\\Download\\RPC FAST APERTURE DATA\\.keys.env");
  const localEnv = parseEnvFile(path.join(ROOT, ".env.local"));

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || cfEnv.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || cfEnv.CLOUDFLARE_API_TOKEN;
  const solRpcFastKey = process.env.RPCFAST_SOLANA_API_KEY || localEnv.RPCFAST_SOLANA_API_KEY || "";
  const ethRpcFastKey = process.env.RPCFAST_ETH_API_KEY || localEnv.RPCFAST_ETH_API_KEY || "";
  const neonDbUrl = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || localEnv.NEON_DATABASE_URL || localEnv.DATABASE_URL || "";
  const exchangeVaultKey = process.env.EXCHANGE_VAULT_KEY || localEnv.EXCHANGE_VAULT_KEY || "";

  if (!accountId || !apiToken) {
    throw new Error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN");
  }

  // 1. Bundle Worker with esbuild (zero node:fs imports)
  fs.mkdirSync(path.dirname(WORKER_OUT), { recursive: true });
  await esbuild.build({
    entryPoints: [WORKER_ENTRY],
    outfile: WORKER_OUT,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    conditions: ["workerd", "worker", "browser"],
    external: ["node:*"],
    minify: true,
    logLevel: "info",
  });
  const bundleCode = fs.readFileSync(WORKER_OUT, "utf8");
  console.log(`Bundled ${WORKER_OUT} (${bundleCode.length} bytes)`);

  const authHeaders = { Authorization: `Bearer ${apiToken}` };
  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;

  // 2. Find or create dedicated KV namespace VETODESK_DESK_KV
  const nsList = await cfApi(`${baseUrl}/storage/kv/namespaces?per_page=100`, { headers: authHeaders });
  let kv = (nsList.result || []).find((n) => n.title === KV_TITLE);
  if (!kv) {
    const created = await cfApi(`${baseUrl}/storage/kv/namespaces`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ title: KV_TITLE }),
    });
    kv = created.result;
    console.log(`Created dedicated KV namespace ${KV_TITLE} (${kv.id})`);
  } else {
    console.log(`Using existing dedicated KV namespace ${KV_TITLE} (${kv.id})`);
  }

  // 3. Upload ES Module Worker with nodejs_compat + observability + DESK_KV binding
  const metadata = {
    main_module: "index.js",
    compatibility_date: "2026-12-26",
    compatibility_flags: ["nodejs_compat"],
    observability: {
      enabled: true,
      traces: { enabled: true },
    },
    bindings: [
      {
        type: "kv_namespace",
        name: "DESK_KV",
        namespace_id: kv.id,
      },
    ],
  };

  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("index.js", new Blob([bundleCode], { type: "application/javascript+module" }), "index.js");

  await cfApi(`${baseUrl}/workers/scripts/${WORKER_NAME}`, {
    method: "PUT",
    headers: authHeaders,
    body: form,
  });
  console.log(`Uploaded Worker ${WORKER_NAME} successfully.`);

  // 4. Upload encrypted Worker secrets (never printed)
  for (const [secretName, secretVal] of [
    ["RPCFAST_SOLANA_API_KEY", solRpcFastKey],
    ["RPCFAST_ETH_API_KEY", ethRpcFastKey],
    ["NEON_DATABASE_URL", neonDbUrl],
    ["EXCHANGE_VAULT_KEY", exchangeVaultKey],
  ]) {
    if (!secretVal) continue;
    await cfApi(`${baseUrl}/workers/scripts/${WORKER_NAME}/secrets`, {
      method: "PUT",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ name: secretName, text: secretVal, type: "secret_text" }),
    });
    console.log(`Encrypted secret ${secretName} uploaded to ${WORKER_NAME}.`);
  }

  // 5. Enable workers.dev subdomain route
  await cfApi(`${baseUrl}/workers/scripts/${WORKER_NAME}/subdomain`, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: true }),
  });

  // 6. Register single autonomous 24/7 Cron Trigger (*/2 * * * * = 720 ticks/24h = 0.72% of 100k quota)
  await cfApi(`${baseUrl}/workers/scripts/${WORKER_NAME}/schedules`, {
    method: "PUT",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify([{ cron: "*/2 * * * *" }]),
  });
  const sched = await cfApi(`${baseUrl}/workers/scripts/${WORKER_NAME}/schedules`, {
    headers: authHeaders,
  });
  const crons = (sched.result?.schedules || []).map((s) => s.cron).join(",");
  console.log(`CRON_SCHEDULES=${crons}`);

  const sub = await cfApi(`${baseUrl}/workers/subdomain`, { headers: authHeaders });
  const workerUrl = `https://${WORKER_NAME}.${sub.result.subdomain}.workers.dev`;
  console.log(`WORKER_URL=${workerUrl}`);
}

main().catch((err) => {
  console.error("CF Deploy failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
