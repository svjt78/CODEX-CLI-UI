import type { PromptTemplate } from "./types.js";

const now = 1_783_724_400;

export const starterTemplates: PromptTemplate[] = [
  {
    id: "analyze-folder",
    name: "Analyze this folder",
    description: "Summarize structure, purpose, risks, and recommended next actions without changes.",
    body: "Analyze the selected workspace: {{workspaceName}}. Summarize its contents, structure, likely purpose, risks, and recommended next actions. Do not modify files.",
    variables: ["workspaceName"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "implement-change",
    name: "Implement a change",
    description: "Analyze, implement, and verify a requested change.",
    body: "Implement this change in {{workspaceName}}: {{objective}}\n\nConstraints:\n{{constraints}}\n\nRun appropriate verification and summarize changed files.",
    variables: ["workspaceName", "objective", "constraints"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "review-documents",
    name: "Review local documents",
    description: "Find inconsistencies, questions, and recommendations in local documents.",
    body: "Review these documents in {{workspaceName}}: {{fileName}}. Produce findings, inconsistencies, open questions, and recommendations. Do not modify files.",
    variables: ["workspaceName", "fileName"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "consolidate-requirements",
    name: "Consolidate requirements",
    description: "Combine requirement sources into a coherent specification.",
    body: "Consolidate the requirement sources in {{workspaceName}} into a coherent specification. Identify conflicts, missing decisions, and recommended resolutions. Output format: {{outputFormat}}.",
    variables: ["workspaceName", "outputFormat"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "create-report",
    name: "Create a report",
    description: "Produce a structured report from provided local materials.",
    body: "Create a structured report from the materials in {{workspaceName}}.\n\nObjective: {{objective}}\nOutput format: {{outputFormat}}\nConstraints: {{constraints}}",
    variables: ["workspaceName", "objective", "outputFormat", "constraints"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "review-changes",
    name: "Review changes",
    description: "Review uncommitted changes without modifying files.",
    body: "Review the current uncommitted changes in {{workspaceName}} for correctness, regressions, security concerns, and missing tests. Do not modify files.",
    variables: ["workspaceName"],
    builtIn: true,
    updatedAt: now
  },
  {
    id: "resume-unfinished-work",
    name: "Resume unfinished work",
    description: "Find incomplete work and continue from a safe checkpoint.",
    body: "Inspect {{workspaceName}} and the current conversation. Identify incomplete work, verify the safe checkpoint, and continue from there. Ask only if a required decision is missing.",
    variables: ["workspaceName"],
    builtIn: true,
    updatedAt: now
  }
];

export function renderTemplate(template: PromptTemplate, values: Record<string, string>): string {
  return template.body.replace(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g, (_match, key: string) => {
    return values[key] ?? "";
  });
}

