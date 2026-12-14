import fs from "node:fs";
import path from "node:path";
import { PolicyViolationError } from "./guards";
import {
  AuditRecord,
  CandidateSetup,
  DailyReport,
  DeskLockState,
  OperatorPolicy,
  OperatorPolicySchema,
  PaperPosition,
  RejectedRecord,
  ResearchMemo,
  SkepticReview,
  TradeTicket,
  WorkspaceFolder,
  WorkspaceFolderSchema,
} from "./types";

const WORKSPACE_FOLDERS: readonly WorkspaceFolder[] = [
  "INBOX",
  "RESEARCH",
  "TICKETS",
  "REJECTED",
  "POSITIONS",
  "AUDIT_LOG",
  "DAILY_REPORTS",
] as const;

const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9]{20,}/,
  /gsk_[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /gho_[A-Za-z0-9]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:seed phrase|mnemonic|privateKey|secretKey|oneTimeCode|totpCode|otpCode)\b\s*[:=]/i,
];

let resolvedWritableRoot: string | null = null;

export function getBundledDeskRoot(): string {
  return path.join(process.cwd(), "GROK_TRADING_DESK");
}

function isDirectoryWritable(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.write-probe-${process.pid}.tmp`);
    fs.writeFileSync(probe, "ok", "utf8");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function getDeskRoot(): string {
  if (resolvedWritableRoot && isDirectoryWritable(resolvedWritableRoot)) {
    return resolvedWritableRoot;
  }

  const customRoot = process.env.GROK_DESK_ROOT;
  if (customRoot) {
    ensureFolderTree(customRoot);
    resolvedWritableRoot = customRoot;
    return resolvedWritableRoot;
  }

  const localRoot = getBundledDeskRoot();
  if (isDirectoryWritable(localRoot)) {
    ensureFolderTree(localRoot);
    resolvedWritableRoot = localRoot;
    return resolvedWritableRoot;
  }

  const tmpRoot = path.join("/tmp", "GROK_TRADING_DESK");
  ensureFolderTree(tmpRoot);
  hydrateWorkspace(localRoot, tmpRoot);
  resolvedWritableRoot = tmpRoot;
  return resolvedWritableRoot;
}

export function resetDeskRootCache(): void {
  resolvedWritableRoot = null;
}

function ensureFolderTree(root: string): void {
  fs.mkdirSync(root, { recursive: true });
  for (const folder of WORKSPACE_FOLDERS) {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
  }
}

function hydrateWorkspace(sourceRoot: string, targetRoot: string): void {
  if (!fs.existsSync(sourceRoot)) return;
  const policySrc = path.join(sourceRoot, "operator-policy.json");
  const policyDst = path.join(targetRoot, "operator-policy.json");
  if (fs.existsSync(policySrc) && !fs.existsSync(policyDst)) {
    fs.copyFileSync(policySrc, policyDst);
  }
  const lockSrc = path.join(sourceRoot, "desk-lock-state.json");
  const lockDst = path.join(targetRoot, "desk-lock-state.json");
  if (fs.existsSync(lockSrc) && !fs.existsSync(lockDst)) {
    fs.copyFileSync(lockSrc, lockDst);
  }
  for (const folder of WORKSPACE_FOLDERS) {
    const srcDir = path.join(sourceRoot, folder);
    const dstDir = path.join(targetRoot, folder);
    if (!fs.existsSync(srcDir)) continue;
    for (const file of fs.readdirSync(srcDir)) {
      if (!file.endsWith(".json")) continue;
      const dstFile = path.join(dstDir, file);
      if (!fs.existsSync(dstFile)) {
        fs.copyFileSync(path.join(srcDir, file), dstFile);
      }
    }
  }
}

export function assertNoSecretsInPayload(serialized: string): void {
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(serialized)) {
      throw new PolicyViolationError(
        "SECRET_IN_WORKSPACE_FORBIDDEN",
        "Refused write: potential credential, API key, private key, or seed phrase detected in GROK_TRADING_DESK payload."
      );
    }
  }
}

export function formatFileTimestamp(date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}-` +
    `${pad(date.getUTCMilliseconds(), 3)}`
  );
}

export function writeTimestampedJson<T>(
  folder: WorkspaceFolder,
  prefixId: string,
  payload: T
): string {
  WorkspaceFolderSchema.parse(folder);
  const root = getDeskRoot();
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });

  const safePrefix = prefixId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  const ts = formatFileTimestamp();
  let fileName = `${ts}_${safePrefix}.json`;
  let targetPath = path.join(dir, fileName);
  let suffix = 1;

  // Never overwrite an earlier decision file
  while (fs.existsSync(targetPath)) {
    fileName = `${ts}-${suffix}_${safePrefix}.json`;
    targetPath = path.join(dir, fileName);
    suffix += 1;
  }

  const serialized = JSON.stringify(payload, null, 2);
  assertNoSecretsInPayload(serialized);
  fs.writeFileSync(targetPath, serialized, { encoding: "utf8", flag: "wx" });
  return fileName;
}

export function readFolderJsonFiles<T extends object>(
  folder: WorkspaceFolder
): Array<T & { fileName: string }> {
  WorkspaceFolderSchema.parse(folder);
  const root = getDeskRoot();
  const dir = path.join(root, folder);
  if (!fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  const items: Array<T & { fileName: string }> = [];
  for (const fileName of files) {
    try {
      const raw = fs.readFileSync(path.join(dir, fileName), "utf8");
      const parsed = JSON.parse(raw) as T;
      items.push({ ...parsed, fileName });
    } catch {
      // Skip malformed entry safely without crashing dashboard
    }
  }
  return items;
}

export function latestById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    map.set(item.id, item);
  }
  return Array.from(map.values()).reverse();
}

export function loadOperatorPolicy(): OperatorPolicy {
  const root = getDeskRoot();
  const candidate = path.join(root, "operator-policy.json");
  const bundled = path.join(getBundledDeskRoot(), "operator-policy.json");
  const filePath = fs.existsSync(candidate) ? candidate : bundled;
  const raw = fs.readFileSync(filePath, "utf8");
  return OperatorPolicySchema.parse(JSON.parse(raw));
}

export function readDeskLockState(): DeskLockState {
  const root = getDeskRoot();
  const lockPath = path.join(root, "desk-lock-state.json");
  if (!fs.existsSync(lockPath)) {
    return {
      status: "ACTIVE",
      reason: "Desk initialized within operator parameters.",
      updatedAt: new Date().toISOString(),
      updatedBy: "OPERATOR_STARTUP",
    };
  }
  try {
    return JSON.parse(fs.readFileSync(lockPath, "utf8")) as DeskLockState;
  } catch {
    return {
      status: "LOCKED",
      reason: "Lock state file unreadable; failing safe to LOCKED.",
      updatedAt: new Date().toISOString(),
      updatedBy: "FAIL_SAFE",
    };
  }
}

export function writeDeskLockState(state: DeskLockState): void {
  const root = getDeskRoot();
  const lockPath = path.join(root, "desk-lock-state.json");
  const serialized = JSON.stringify(state, null, 2);
  assertNoSecretsInPayload(serialized);
  fs.writeFileSync(lockPath, serialized, "utf8");
}

export function listWorkspaceIndex(): Record<WorkspaceFolder, string[]> {
  const root = getDeskRoot();
  const result = {} as Record<WorkspaceFolder, string[]>;
  for (const folder of WORKSPACE_FOLDERS) {
    const dir = path.join(root, folder);
    result[folder] = fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((f) => f.endsWith(".json"))
          .sort()
          .reverse()
      : [];
  }
  return result;
}

export function readWorkspaceFileSafe(folder: WorkspaceFolder, fileName: string): unknown {
  WorkspaceFolderSchema.parse(folder);
  if (
    !fileName.endsWith(".json") ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("..")
  ) {
    throw new PolicyViolationError("INVALID_FILE_PATH", "Invalid workspace filename.");
  }
  const dir = path.resolve(getDeskRoot(), folder);
  const fullPath = path.resolve(dir, fileName);
  if (!fullPath.startsWith(dir + path.sep)) {
    throw new PolicyViolationError("PATH_TRAVERSAL_BLOCKED", "Path traversal blocked.");
  }
  if (!fs.existsSync(fullPath)) {
    throw new PolicyViolationError("FILE_NOT_FOUND", `File ${folder}/${fileName} not found.`);
  }
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

export function readAllDeskCollections() {
  const candidates = latestById(readFolderJsonFiles<CandidateSetup>("INBOX"));
  const researchAll = readFolderJsonFiles<ResearchMemo>("RESEARCH");
  const memos = latestById(researchAll.filter((r) => "thesis" in r));
  const skepticReviews = readFolderJsonFiles<SkepticReview>("RESEARCH")
    .filter((r) => "checks" in r)
    .reverse();
  const tickets = latestById(readFolderJsonFiles<TradeTicket>("TICKETS"));
  const rejectedRecords = readFolderJsonFiles<RejectedRecord>("REJECTED").reverse();
  const positions = latestById(readFolderJsonFiles<PaperPosition>("POSITIONS"));
  const auditLog = readFolderJsonFiles<AuditRecord>("AUDIT_LOG").reverse();
  const dailyReports = readFolderJsonFiles<DailyReport>("DAILY_REPORTS").reverse();

  return {
    candidates,
    memos,
    skepticReviews,
    tickets,
    rejectedRecords,
    positions,
    auditLog,
    dailyReports,
  };
}
