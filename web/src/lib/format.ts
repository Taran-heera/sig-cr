export const TYPE_LABEL: Record<string, string> = {
  parties: "Parties", definitions: "Definitions", liability: "Limitation of liability", indemnity: "Indemnity",
  payment: "Fees and payment", sla: "Service levels", confidentiality: "Confidentiality", data_protection: "Data protection",
  termination: "Termination", term_renewal: "Term and renewal", governing_law: "Governing law", warranty: "Warranties",
  ip: "Intellectual property", insurance: "Insurance", assignment: "Assignment", signatures: "Signatures", general: "General", heading: "Heading",
};

export const KIND_LABEL: Record<string, string> = {
  money: "Amount", percent: "Percentage", duration: "Period", date: "Date", entity: "Entity", party: "Party",
  clause: "Clause", required: "Required clause", term: "Defined term", relation: "Relational check", text: "Wording",
};

export const STATUS_LABEL: Record<string, string> = {
  drafting: "Drafting", awaiting: "Awaiting counterparty", in_review: "In review", finalized: "Finalized",
  committed: "Committed", pending: "Needs review", approved: "Approved", rejected: "Rejected", blocked: "Blocked",
  overridden: "Overridden", rolled_back: "Rolled back", commit: "Commit", flag: "Flag", block: "Block",
  accepted: "Accepted", quarantined: "Quarantined", verified: "Verified", staged: "Staged", sent: "Sent", checked: "Checked",
  authorized: "Authorized", unintended: "Unintended", counterparty: "Counterparty",
};

export const TRUST_LABEL: Record<string, string> = {
  signature_verified: "Signature verified", authenticated_channel: "Authenticated channel", unverified: "Unverified", internal: "Internal",
};

export const CHANNEL_LABEL: Record<string, string> = {
  portal_signed: "Portal · signed", portal: "Deal portal", email_dkim: "Email · DKIM", email: "Email", upload: "Manual upload", internal: "Internal",
};

export const CATEGORY_LABEL: Record<string, string> = {
  document: "Document", redline: "Redline", memory: "Memory", context: "Context", rollback: "Rollback",
  intake: "Intake", outbound: "Outbound", system: "System",
};

export const METHOD_LABEL: Record<string, string> = { deterministic: "Rule", heuristic: "Heuristic", llm: "LLM" };

export function ago(iso: string | null | undefined) {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

export function dateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export const pct = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`);
export const usd = (v: number) => (v ? `USD ${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}` : "—");
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const short = (h: string, n = 10) => (h ? `${h.slice(0, n)}…` : "");
export const initials = (s: string) => s.split(/[\s.·]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
