// Shared domain types. Every entry point (Rovo actions, MCP tools, assignable
// agent, triggers, UI resolvers) speaks in these shapes.

export type DecisionStatus = 'active' | 'superseded' | 'reverted' | 'proposed';
export type SourceProduct = 'confluence' | 'jira' | 'bitbucket' | 'manual';
export type Severity = 'low' | 'medium' | 'high';
export type AlertState = 'open' | 'acknowledged' | 'dismissed' | 'superseded';

export interface DecisionSource {
  product: SourceProduct;
  id: string; // page id, issue key, PR id ("repo#12"), or "manual"
  url: string;
  excerpt: string; // the exact sentence(s) the decision came from
  title?: string; // page title / issue summary / PR title
}

export interface LinkedWork {
  product: string;
  id: string;
  url: string;
  title?: string;
}

export interface Decision {
  id: string; // dk_<hash>
  title: string;
  summary: string;
  rationale: string;
  alternatives: string[];
  tags: string[];
  status: DecisionStatus;
  decidedBy: string[]; // Atlassian account ids
  decidedAt: string; // ISO date
  source: DecisionSource;
  linkedWork: LinkedWork[];
  supersedes?: string;
  supersededBy?: string;
  confidence: number; // 0..1
  graphId?: string;
  graphSyncedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DriftTarget {
  product: 'jira' | 'bitbucket';
  id: string;
  url: string;
  title?: string;
}

export interface DriftAlert {
  id: string;
  decisionId: string;
  decisionTitle: string;
  decisionUrl: string;
  target: DriftTarget;
  reason: string;
  severity: Severity;
  state: AlertState;
  commentPosted: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Raw candidate returned by the extractor before it becomes a Decision. */
export interface ExtractedDecision {
  title: string;
  summary: string;
  rationale: string;
  alternatives: string[];
  tags: string[];
  excerpt: string;
  confidence: number;
  reverses?: string; // free text naming an older choice this one reverses
}

export interface ExtractInput {
  text: string;
  product: SourceProduct;
  sourceId: string;
  url: string;
  title?: string;
  authorAccountId?: string;
  date?: string;
  linkedWork?: LinkedWork[];
}

export interface WorkItem {
  product: 'jira' | 'bitbucket';
  id: string;
  url: string;
  title: string;
  description: string;
  changedFiles?: string[];
  projectKey?: string;
  components?: string[];
  people?: string[];
  numericId?: string; // Jira issue id, needed for graph ARIs
}

export interface DriftConflict {
  decisionId: string;
  reason: string;
  severity: Severity;
}

export interface DriftResult {
  work: { product: string; id: string; url: string; title: string };
  candidates: Array<Pick<Decision, 'id' | 'title' | 'status'> & { url: string; score: number }>;
  conflicts: Array<DriftConflict & { decisionTitle: string; decisionUrl: string; excerpt: string }>;
  alertsCreated: number;
  commentPosted: boolean;
  graphContext: GraphContext;
  usedLlm: boolean;
}

export interface GraphContext {
  available: boolean;
  relatedWork: Array<{ id: string; title: string; type: string }>;
  people: Array<{ id: string; name?: string }>;
  note?: string;
}

export interface Settings {
  sources: { confluence: boolean; jira: boolean; bitbucket: boolean };
  confidenceThreshold: number; // 0..1
  spaces: string[]; // Confluence space keys to scan; empty = all
  projects: string[]; // Jira project keys to scan; empty = all
  postComments: boolean;
  minCommentSeverity: Severity;
  llmModel: string;
  bitbucket: { workspace: string; repos: string[] };
}

export interface Stats {
  totalDecisions: number;
  activeDecisions: number;
  openAlerts: number;
  supersededThisMonth: number;
  byProduct: Record<string, number>;
  byTag: Array<{ tag: string; count: number }>;
  graphSynced: number;
}

export interface ScanReport {
  scanned: number;
  extracted: number;
  saved: number;
  superseded: number;
  driftChecked: number;
  alerts: number;
  errors: string[];
}
