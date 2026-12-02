export type Decision = "commit" | "flag" | "block";
export type ItemStatus = "committed" | "pending" | "approved" | "rejected" | "blocked" | "overridden" | "rolled_back";
export type Severity = "critical" | "high" | "medium" | "low";
export type MemState = "RETAIN" | "VERIFY" | "DOWNGRADE" | "QUARANTINE" | "FORGET";
export type NegStatus = "drafting" | "awaiting" | "in_review" | "finalized";

export interface Clause {
  id: string;
  kind: "preamble" | "heading" | "clause";
  number: string;
  prefix: string;
  heading: string;
  section: string;
  text: string;
  type: string;
}
export interface Doc {
  title: string;
  clauses: Clause[];
}
export interface Invariant {
  key: string;
  kind: string;
  clause_id: string | null;
  label: string;
  raw: string;
  norm: string;
  value: unknown;
  start?: number;
  end?: number;
}
export interface Version {
  id: number;
  seq: number;
  round: number;
  kind: string;
  status: string;
  author: string;
  content_hash: string;
  prev_chain_hash: string;
  chain_hash: string;
  parent_id: number | null;
  run_id: number | null;
  document_id: number | null;
  note: string;
  created_at: string;
  clauses: number;
  invariant_count: number;
  doc?: Doc;
  invariants?: Invariant[];
}
export interface ValueRef {
  key: string;
  raw: string;
  norm: string;
  value: unknown;
}
export interface Verdict {
  label: "authorized" | "unintended" | "counterparty";
  confidence: number;
  reason: string;
  method: "deterministic" | "heuristic" | "llm";
  source?: string | null;
  ambiguous?: boolean;
}
export interface Change {
  id: string;
  kind: string;
  op: string;
  key: string;
  before: ValueRef | null;
  after: ValueRef | null;
  label: string;
  severity: Severity;
  verdict?: Verdict;
}
export interface Proposal {
  clause_id: string;
  op: string;
  authority: string;
  rule_ids: string[];
  rationale: string;
  comment: string;
  internal?: string;
}
export interface Item {
  id: number;
  run_id: number;
  clause_id: string;
  number: string;
  heading: string;
  op: string;
  before_text: string | null;
  after_text: string | null;
  proposal: Proposal | null;
  changes: Change[];
  decision: Decision;
  status: ItemStatus;
  severity: Severity;
  confidence: number;
  reason: string;
  authority: string;
  decided_by: string | null;
  decided_at: string | null;
  note: string;
  created_at: string;
  run_code?: string;
  run_mode?: string;
  round?: number;
  negotiation?: string;
  negotiation_title?: string;
  counterparty?: string;
}
export interface TraceStep {
  node: string;
  ms: number;
  summary: string;
}
export interface Run {
  id: number;
  code: string;
  round: number;
  instruction: string;
  use_playbook: boolean;
  mode: string;
  faults: string[];
  agent: string;
  base_version_id: number;
  staged_version_id: number | null;
  result_version_id: number | null;
  scope: { global: boolean; clauses: Record<string, { kinds: string[]; values: Record<string, string[]>; predicates: { rule: string; text: string }[]; sources: { type: string; ref: string }[] }>; sources: { type: string; ref: string; text: string }[] };
  trace: TraceStep[];
  metrics: Record<string, number>;
  truth: { fault: string; clause_id: string | null; kind: string; before: string | null; after: string | null }[];
  notes: string[];
  actor: string;
  created_at: string;
  items?: Item[];
}
export interface NegSummary {
  code: string;
  title: string;
  contract_type: string;
  counterparty: string;
  our_party: string;
  status: NegStatus;
  round: number;
  value_usd: number;
  owner: string;
  required_types: string[];
  created_at: string;
  updated_at: string;
  pending: number;
  blocked: number;
  quarantined_memories: number;
  quarantined_documents?: number;
  committed?: number;
  version?: number | null;
  invariants?: number;
  type_label: string;
}
export interface NegDetail extends NegSummary {
  current: Version | null;
  original_seq: number | null;
  last_sent_seq: number | null;
  chain: { valid: boolean; checked?: number; broken_at?: number };
}
export interface MemoryItem {
  id: number;
  key: string;
  subject: string;
  value: string;
  detail: string;
  kind: string;
  party: string;
  round: number;
  source: Record<string, string>;
  source_trust: string;
  verified: boolean;
  superseded_by: number | null;
  state: MemState;
  state_reason: string;
  contradicts: number[];
  resolved: boolean;
  history: { at: string; state: string; reason: string }[];
  created_at: string;
  updated_at: string;
}
export interface Segment {
  id: number;
  seq: number;
  round: number;
  kind: string;
  author: string;
  text: string;
  tokens: number;
  future_utility: number;
  criticality: number;
  invariant_dependency: number;
  score: number;
  decision: "keep" | "summarize" | "drop";
  created_at: string;
}
export interface PolicyResult {
  policy: string;
  budget: number;
  tokens: number;
  kept: number;
  summarized: number;
  dropped: number;
  facts_total: number;
  facts_survived: number;
  survival: number;
  lost: string[];
}
export interface ContextView {
  budget: number;
  policy: string;
  pinned: { text: string; tokens: number; facts: string[] };
  segments: Segment[];
  history_tokens: number;
  policies: Record<string, PolicyResult>;
  weights: Record<string, number>;
}
export interface DocumentRec {
  id: number;
  code: string;
  round: number;
  direction: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  sender: string;
  channel: string;
  source_trust: string;
  parser: Record<string, unknown>;
  scan: { type: string; severity: string; detail: string; excerpt: string }[];
  reconciliation: { passed: boolean; quarantine: boolean; correspondence?: boolean; simulated_fault?: string; simulated_ocr?: boolean; clauses?: number; checks: { id: string; label: string; passed: boolean; detail: string; na?: boolean }[] };
  status: string;
  version_id: number | null;
  received_at: string;
  negotiation?: string;
  negotiation_title?: string;
}
export interface AuditEvent {
  id: number;
  category: string;
  action: string;
  actor: string;
  summary: string;
  payload?: Record<string, unknown>;
  negotiation: string | null;
  prev_hash?: string;
  hash: string;
  created_at: string;
}
export interface Rule {
  id: string;
  title: string;
  category: string;
  handler: string;
  params: Record<string, unknown>;
  preferred_text: string;
  comment: string;
  internal: string;
  severity: Severity;
  enabled: boolean;
  updated_at: string;
}
export interface Position {
  id: string;
  label: string;
  kind: string;
  norm: string;
  raw: string;
  phrases: string[];
}
export interface Finding {
  position_id: string | null;
  label: string;
  severity: string;
  method: string;
  detail: string;
  excerpt: string;
}
export interface Overview {
  generated_at: string;
  window_days: number;
  kpis: Record<string, number | boolean>;
  series: { date: string; commit: number; flag: number; block: number }[];
  methods: Record<string, number>;
  blocked_kinds: Record<string, number>;
  memory_states: Record<MemState, number>;
  severity: Record<string, number>;
  negotiations: NegSummary[];
  prevented: Item[];
  attention: Item[];
  activity: AuditEvent[];
}
export interface Meta {
  app: string;
  tenant: string;
  our_party: string;
  contract_types: { key: string; label: string }[];
  faults: { key: string; label: string }[];
  conversion_faults: { key: string; label: string }[];
  channels: { key: string; trust: string }[];
  memory_states: { key: MemState; help: string }[];
  llm: { enabled: boolean; ready: boolean; model: string; credential: boolean; error: string | null };
  threshold: number;
}
export interface EvalRun {
  id: number;
  kind: string;
  label: string;
  agent: string;
  config: Record<string, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  results: any;
  duration_ms: number;
  created_at: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "Cannot reach the SIG-CR API. Is the backend running on port 8000?");
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = typeof body.detail === "string" ? body.detail : Array.isArray(body.detail) ? body.detail.map((d: { msg: string }) => d.msg).join("; ") : JSON.stringify(body);
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  Object.entries(p).forEach(([k, v]) => v !== undefined && v !== null && v !== "" && s.set(k, String(v)));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const ACTOR = "A. Menon · Legal Counsel";

export const api = {
  health: () => request<{ status: string; version: string; database: string; audit_chain: boolean; events: number }>("/api/health"),
  meta: () => request<Meta>("/api/meta"),
  overview: () => request<Overview>("/api/overview"),
  negotiations: (p: { status?: string; q?: string } = {}) => request<NegSummary[]>(`/api/negotiations${qs(p)}`),
  createNegotiation: (b: { contract_type: string; counterparty: string; title?: string; value_usd?: number; with_template: boolean }) =>
    request<NegSummary>("/api/negotiations", json("POST", b)),
  negotiation: (code: string) => request<NegDetail>(`/api/negotiations/${code}`),
  patchNegotiation: (code: string, status: NegStatus) => request<NegSummary>(`/api/negotiations/${code}`, json("PATCH", { status, actor: ACTOR })),
  versions: (code: string) => request<{ items: Version[]; chain: { valid: boolean }; current_id: number }>(`/api/negotiations/${code}/versions`),
  version: (code: string, seq: number) => request<Version>(`/api/negotiations/${code}/versions/${seq}`),
  compare: (code: string, a: number, b: number) =>
    request<{ a: Version; b: Version; hunks: (Omit<Item, "id" | "run_id" | "status" | "decision"> & { segments: { op: string; text: string }[] })[] }>(
      `/api/negotiations/${code}/compare${qs({ a, b })}`
    ),
  rollback: (code: string, seq: number, reason: string) => request<Version>(`/api/negotiations/${code}/rollback`, json("POST", { seq, reason, actor: ACTOR })),
  runs: (code: string) => request<Run[]>(`/api/negotiations/${code}/runs`),
  createRun: (code: string, b: { instruction: string; use_playbook: boolean; mode: string; faults: string[] }) =>
    request<Run>(`/api/negotiations/${code}/runs`, json("POST", { ...b, actor: ACTOR })),
  decide: (id: number, action: "approve" | "reject", note: string) => request<Item>(`/api/items/${id}/decision`, json("POST", { action, note, actor: ACTOR })),
  review: (p: { status?: string; severity?: string; negotiation?: string } = {}) =>
    request<{ items: Item[]; counts: Record<string, number> }>(`/api/review${qs(p)}`),
  upload: (code: string, form: FormData) => request<{ document: DocumentRec; outcome: string; version?: number; run?: Run; claims?: number }>(`/api/negotiations/${code}/documents`, { method: "POST", body: form }),
  negDocuments: (code: string) => request<DocumentRec[]>(`/api/negotiations/${code}/documents`),
  documents: (status?: string) => request<DocumentRec[]>(`/api/documents${qs({ status })}`),
  memory: (code: string, q?: string) =>
    request<{ items: MemoryItem[]; states: MemState[]; help: Record<MemState, string>; retrieval?: { id: number; score: number; relevance: number; state_weight: number; trust_weight: number; recency: number; blocked: boolean }[]; similarity_only?: { id: number; relevance: number }[] }>(
      `/api/negotiations/${code}/memory${qs({ q })}`
    ),
  resolveMemory: (id: number, state: MemState | null, reason: string) => request<MemoryItem>(`/api/memory/${id}/resolve`, json("POST", { state, reason, actor: ACTOR })),
  context: (code: string, budget?: number, policy?: string) => request<ContextView>(`/api/negotiations/${code}/context${qs({ budget, policy })}`),
  outboundDraft: (code: string) => request<{ draft: string; history: { id: number; round: number; status: string; body: string; findings: Finding[]; actor: string; created_at: string }[] }>(`/api/negotiations/${code}/outbound`),
  outbound: (code: string, body: string, send: boolean) => request<{ id: number; status: string; findings: Finding[] }>(`/api/negotiations/${code}/outbound`, json("POST", { body, send, actor: ACTOR })),
  clauseHistory: (code: string, cid: string) =>
    request<{ seq: number; round: number; kind: string; author: string; text: string | null; created_at: string; segments: { op: string; text: string }[] | null }[]>(`/api/negotiations/${code}/clauses/${cid}/history`),
  audit: (p: { negotiation?: string; category?: string; q?: string } = {}) => request<{ items: AuditEvent[]; total: number; categories: Record<string, number> }>(`/api/audit${qs(p)}`),
  verifyAudit: () => request<{ valid: boolean; checked: number; head?: string; broken_at?: number; ms: number }>("/api/audit/verify"),
  playbook: () => request<{ rules: Rule[]; positions: Position[] }>("/api/playbook"),
  updateRule: (id: string, b: Partial<Rule>) => request<Rule>(`/api/playbook/rules/${id}`, json("PUT", { ...b, actor: ACTOR })),
  addPosition: (b: { label: string; raw: string; phrases: string[] }) => request<Position[]>("/api/playbook/positions", json("POST", { ...b, actor: ACTOR })),
  deletePosition: (id: string) => request<Position[]>(`/api/playbook/positions/${id}`, { method: "DELETE" }),
  evaluation: () => request<{ experiments: { kind: string; label: string }[]; latest: Record<string, EvalRun>; history: Record<string, { id: number; created_at: string; duration_ms: number }[]> }>("/api/evaluation"),
  runEvaluation: (b: { kinds: string[]; trials: number; seed: number; use_llm: boolean }) =>
    request<{ experiments: { kind: string; label: string }[]; latest: Record<string, EvalRun>; history: Record<string, { id: number; created_at: string; duration_ms: number }[]> }>("/api/evaluation/run", json("POST", b)),
  settings: () => request<{ values: Record<string, number | boolean>; defaults: Record<string, number | boolean> }>("/api/settings"),
  saveSettings: (b: Record<string, number | boolean>) => request<{ values: Record<string, number | boolean>; defaults: Record<string, number | boolean> }>("/api/settings", json("PUT", b)),
  resetSettings: () => request<{ values: Record<string, number | boolean>; defaults: Record<string, number | boolean> }>("/api/settings/reset", { method: "POST" }),
  resetDemo: () => request<{ ok: boolean }>("/api/demo/reset", { method: "POST" }),
};
