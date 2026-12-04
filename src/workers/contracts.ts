export type AuditStatus =
  | "queued"
  | "validating"
  | "crawling"
  | "analyzing"
  | "completed"
  | "partial"
  | "failed";

export interface AuditRunPolicy {
  maxPages: number;
  isGuest: boolean;
  respectRobots: boolean;
}

export const GUEST_AUDIT_POLICY: AuditRunPolicy = {
  maxPages: 10,
  isGuest: true,
  respectRobots: true,
} as const;

export const MEMBER_AUDIT_POLICY: AuditRunPolicy = {
  maxPages: 25,
  isGuest: false,
  respectRobots: true,
} as const;
