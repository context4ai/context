export interface ProjectVerifyIssue {
  severity: "error" | "warning";
  code: string;
  path?: string;
  line?: number;
  collection?: string;
  view_ref?: string;
  node_ref?: string;
  source_keys?: string[];
  message: string;
  reference_states?: Array<{ section_id: string; state: "current" | "moved" | "ambiguous" | "not-found" | "unavailable"; reason?: string }>;
}

export interface ProjectVerifyResult {
  ok: boolean;
  evidenceStatus: "pass" | "pass-with-unverifiable-evidence" | "fail";
  issues: ProjectVerifyIssue[];
  /** Remote source modes only: how each cited repository was read. */
  sourceAccess?: Array<{ source_ref: string; access: string; site?: string; repository?: string; commit?: string; reason_code?: string; reason?: string }>;
  /** The one authorization step, when sources wait for it. */
  sourceAuthorization?: { reason: string; next_action: Readonly<Record<string, unknown>> };
}
