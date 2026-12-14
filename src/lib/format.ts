export function formatCryptoUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  const abs = Math.abs(value);
  let decimals = 2;
  if (abs > 0 && abs < 0.01) decimals = 6;
  else if (abs >= 0.01 && abs < 1) decimals = 4;
  else if (abs >= 1 && abs < 100) decimals = 3;
  else if (abs >= 100) decimals = 2;

  const sign = value < 0 ? "-" : "";
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatSignedUsd(value: number): string {
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCompactUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0";
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

export function formatUtcTimestamp(iso: string): string {
  if (!iso) return "-";
  return iso.replace("T", " ").slice(0, 19) + " UTC";
}

