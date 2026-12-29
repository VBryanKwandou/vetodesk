import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "cloudflare-worker", "src");
const OUT_DIR = path.join(ROOT, "public", "data");
const FILES = [
  "bot-10y-data.json",
  "aperture-500-data.json",
  "venue-trial-data.json",
  "mtf-stress-data.json",
  "forward-test-data.json",
];

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const name of FILES) {
  const src = path.join(SRC_DIR, name);
  const dst = path.join(OUT_DIR, name);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source JSON: ${src}`);
  }
  fs.copyFileSync(src, dst);
  const kb = (fs.statSync(dst).size / 1024).toFixed(1);
  console.log(`Synced ${name} -> public/data/${name} (${kb} KB)`);
}
