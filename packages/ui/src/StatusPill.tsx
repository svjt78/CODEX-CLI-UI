import type { ReactNode } from "react";

export interface StatusPillProps {
  tone: "neutral" | "good" | "warning" | "danger" | "active";
  children: ReactNode;
}

export function StatusPill({ tone, children }: StatusPillProps) {
  return <span className={`status-pill status-pill-${tone}`}>{children}</span>;
}

