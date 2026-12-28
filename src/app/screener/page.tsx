import React from "react";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";
import { RealtimeBotScreener } from "@/components/RealtimeBotScreener";

export default function ScreenerPage() {
  return (
    <OperatorLoginGate>
      <RealtimeBotScreener />
    </OperatorLoginGate>
  );
}
