import React from "react";
import { ExchangeApiHub } from "@/components/ExchangeApiHub";
import { OperatorLoginGate } from "@/components/OperatorLoginGate";

export default function ExchangesPage() {
  return (
    <OperatorLoginGate>
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <ExchangeApiHub />
      </div>
    </OperatorLoginGate>
  );
}
