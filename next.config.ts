import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/**": ["./GROK_TRADING_DESK/**/*"],
  },
};

export default nextConfig;
