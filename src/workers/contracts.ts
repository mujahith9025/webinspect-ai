export type AuditStatus =
  | "queued"
  | "crawling"
  | "analyzing"
  | "scoring"
  | "done"
  | "partial"
  | "failed"
  | "cancelled";

export interface AuditRunPolicy {
  maxPages: number;
  maxDepth: number;
  isGuest: boolean;
  respectRobots: boolean;
}

export const GUEST_AUDIT_POLICY: AuditRunPolicy = {
  maxPages: 10,
  maxDepth: 5,
  isGuest: true,
  respectRobots: true,
} as const;

export const MEMBER_AUDIT_POLICY: AuditRunPolicy = {
  maxPages: 50,
  maxDepth: 5,
  isGuest: false,
  respectRobots: true,
} as const;
