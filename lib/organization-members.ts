/**
 * Shapes for an Organization's members, invitations and audit trail, as the
 * pinned aihub-be contract returns them. Each parser returns null for a body
 * that does not match, so the BFF answers 502 instead of passing it on.
 */

export type MemberRole = "owner" | "admin" | "member";

export type OrganizationMember = {
  username: string;
  role: MemberRole;
  status: "active" | "disabled";
};

export type OrganizationInvitation = {
  invitation_id: string;
  email: string;
  role: MemberRole;
  invited_by_username: string;
  created_at: string;
  expires_at: string;
  status: "pending";
};

export type OrganizationAuditEvent = {
  event_id: string;
  action: string;
  outcome: "applied" | "denied";
  actor_username: string;
  target_label: string | null;
  occurred_at: string;
};

export const MEMBER_ROLES: MemberRole[] = ["owner", "admin", "member"];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function role(value: unknown): value is MemberRole {
  return MEMBER_ROLES.includes(value as MemberRole);
}

function listOf<T>(
  value: unknown,
  key: string,
  parse: (item: Record<string, unknown>) => T | null
): { items: T[]; next_cursor: string | null } | null {
  const data = record(record(value)?.data);
  const items = data?.[key];
  const cursor = data?.next_cursor;
  if (!Array.isArray(items) || !(cursor === null || text(cursor))) return null;
  const parsed: T[] = [];
  for (const item of items) {
    const row = record(item);
    const value = row && parse(row);
    if (!value) return null;
    parsed.push(value);
  }
  return { items: parsed, next_cursor: cursor };
}

export function parseMemberList(value: unknown) {
  return listOf<OrganizationMember>(value, "members", (row) =>
    text(row.username) &&
    role(row.role) &&
    (row.status === "active" || row.status === "disabled")
      ? { username: row.username, role: row.role, status: row.status }
      : null
  );
}

export function parseInvitationList(value: unknown) {
  return listOf<OrganizationInvitation>(value, "invitations", parseInvitation);
}

function parseInvitation(
  row: Record<string, unknown>
): OrganizationInvitation | null {
  return text(row.invitation_id) &&
    text(row.email) &&
    role(row.role) &&
    text(row.invited_by_username) &&
    text(row.created_at) &&
    text(row.expires_at) &&
    row.status === "pending"
    ? {
        invitation_id: row.invitation_id,
        email: row.email,
        role: row.role,
        invited_by_username: row.invited_by_username,
        created_at: row.created_at,
        expires_at: row.expires_at,
        status: "pending",
      }
    : null;
}

/** The created invitation: the list's fields minus who sent it and when. */
export function parseCreatedInvitation(value: unknown) {
  const row = record(record(value)?.data);
  return row &&
    text(row.invitation_id) &&
    text(row.email) &&
    role(row.role) &&
    text(row.expires_at)
    ? {
        invitation_id: row.invitation_id,
        email: row.email,
        role: row.role,
        expires_at: row.expires_at,
      }
    : null;
}

export function parseAuditEvents(value: unknown) {
  return listOf<OrganizationAuditEvent>(value, "events", (row) =>
    text(row.event_id) &&
    text(row.action) &&
    (row.outcome === "applied" || row.outcome === "denied") &&
    text(row.actor_username) &&
    (row.target_label === null || typeof row.target_label === "string") &&
    text(row.occurred_at)
      ? {
          event_id: row.event_id,
          action: row.action,
          outcome: row.outcome,
          actor_username: row.actor_username,
          target_label: row.target_label,
          occurred_at: row.occurred_at,
        }
      : null
  );
}

/** The invitation body the BFF forwards, or null when it would be a 400. */
export function parseInvitationInput(
  value: unknown
): { email: string; role: MemberRole } | null {
  const body = record(value);
  if (!body) return null;
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (
    email.length < 3 ||
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+$/u.test(email) ||
    !role(body.role)
  )
    return null;
  return { email, role: body.role };
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  "organization.created": "tạo Organization",
  "organization.renamed": "đổi tên Organization",
  "organization.suspended": "tạm ngưng Organization",
  "organization.restored": "khôi phục Organization",
  "organization.identity_config_set": "cấu hình xác thực người dùng",
  "organization.writing_embed_origin_added": "thêm origin Writing iframe",
  "organization.writing_embed_origin_removed": "xóa origin Writing iframe",
  "organization.entitlement_granted": "bật dịch vụ",
  "invitation.sent": "gửi lời mời",
  "invitation.resent": "gửi lại lời mời",
  "invitation.accepted": "chấp nhận lời mời",
  "invitation.revoked": "thu hồi lời mời",
  "membership.role_changed": "đổi vai trò",
  "membership.disabled": "vô hiệu hoá thành viên",
  "membership.owner_transferred": "chuyển quyền owner",
  "membership.owner_attached": "gán owner",
  "api_key.created": "tạo API key",
  "api_key.rotated": "xoay API key",
  "api_key.revoked": "thu hồi API key",
};

/** Falls back to the raw action for one added after this list. */
export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action;
}
