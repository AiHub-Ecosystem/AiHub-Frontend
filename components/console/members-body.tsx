"use client";

import { useState } from "react";
import { useConsoleOrganization } from "@/components/console/console-bodies";
import { initials } from "@/components/console/console-nav";
import { ConsoleShell } from "@/components/console/console-shell";
import { REFRESH_EVENT, useDpopJson } from "@/components/console/use-dpop-json";
import { RosterUnavailable } from "@/components/organizations/roster-unavailable";
import { dpopFetch } from "@/lib/dpop-fetch";
import {
  MEMBER_ROLES,
  type MemberRole,
  type OrganizationInvitation,
  type OrganizationMember,
} from "@/lib/organization-members";
import {
  membershipRoleLabel,
  type OrganizationMembership,
} from "@/lib/organizations";
import { isSandboxOrganization } from "@/lib/sandbox-organization";

type List<T> = { data?: { items: T[]; next_cursor: string | null } };

const date = (value: string) =>
  new Date(value).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

const ROLE_DUTIES: Record<MemberRole, string> = {
  owner:
    "Toàn quyền: đổi tên, cấu hình xác thực người dùng, chuyển quyền owner.",
  admin: "Quản lý API key, webhooks và billing.",
  member: "Xem tổng quan, usage, chất lượng chấm và tài liệu.",
};

function InviteForm({ organizationId }: { organizationId: string }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("member");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<"sent" | "invalid" | "failed" | null>(
    null
  );
  // One key per attempt, repeated on a retry of the same attempt.
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID());

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setResult(null);
    try {
      const response = await dpopFetch(
        `/app/api/organizations/${encodeURIComponent(organizationId)}/invitations`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": attemptKey,
          },
          body: JSON.stringify({ email, role }),
        }
      );
      if (response.ok) {
        setResult("sent");
        setEmail("");
        setAttemptKey(crypto.randomUUID());
        window.dispatchEvent(new Event(REFRESH_EVENT));
      } else setResult(response.status === 400 ? "invalid" : "failed");
    } catch {
      setResult("failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="cx-card cx-mb" onSubmit={submit}>
      <div className="cx-chead">
        <div>
          <h2>Mời thành viên</h2>
          <div className="cx-sub">
            Người được mời nhận email kèm link tham gia.
          </div>
        </div>
      </div>
      <div className="cx-form">
        <label className="cx-field">
          Email
          <input
            autoComplete="off"
            className="cx-inp"
            onChange={(event) => {
              setEmail(event.target.value);
              setAttemptKey(crypto.randomUUID());
            }}
            placeholder="dev@edtech.vn"
            required
            type="email"
            value={email}
          />
        </label>
        <label className="cx-field">
          Vai trò
          <select
            className="cx-inp"
            onChange={(event) => {
              setRole(event.target.value as MemberRole);
              setAttemptKey(crypto.randomUUID());
            }}
            value={role}
          >
            {MEMBER_ROLES.filter((item) => item !== "owner").map((item) => (
              <option key={item} value={item}>
                {membershipRoleLabel(item)}
              </option>
            ))}
          </select>
        </label>
        <button className="cx-btn cx-btn--p" disabled={pending} type="submit">
          {pending ? "Đang gửi…" : "Gửi lời mời"}
        </button>
      </div>
      {result === "sent" && (
        <p className="cx-alert cx-alert--ok" role="status">
          Đã gửi lời mời.
        </p>
      )}
      {result === "invalid" && (
        <p className="cx-alert cx-alert--err" role="alert">
          Email hoặc vai trò không hợp lệ, hoặc người này đã là thành viên.
        </p>
      )}
      {result === "failed" && (
        <p className="cx-alert cx-alert--err" role="alert">
          Chưa gửi được lời mời. Gửi lại sẽ không tạo lời mời trùng.
        </p>
      )}
    </form>
  );
}

function MemberTable({ members }: { members: OrganizationMember[] }) {
  return (
    <div className="cx-tscroll">
      <table className="cx-tbl">
        <thead>
          <tr>
            <th scope="col">Thành viên</th>
            <th scope="col">Vai trò</th>
            <th scope="col">Trạng thái</th>
          </tr>
        </thead>
        <tbody>
          {members.map((member) => (
            <tr key={member.username}>
              <td>
                <div className="cx-member">
                  <span aria-hidden="true" className="cx-avatar">
                    {initials(member.username)}
                  </span>
                  <b>{member.username}</b>
                </div>
              </td>
              <td>
                <span className="cx-role">
                  {membershipRoleLabel(member.role)}
                </span>
              </td>
              <td>
                <span
                  className={`cx-pill ${member.status === "active" ? "cx-pill--soft-ok" : ""}`}
                >
                  {member.status === "active" ? "Đang hoạt động" : "Đã vô hiệu"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Invitations({ organizationId }: { organizationId: string }) {
  const { data, loading } = useDpopJson<List<OrganizationInvitation>>(
    `/app/api/organizations/${encodeURIComponent(organizationId)}/invitations`
  );
  const invitations = data?.data?.items;
  if (loading) return null;
  return (
    <div className="cx-card cx-mb">
      <div className="cx-chead">
        <h2>Lời mời đang chờ</h2>
      </div>
      {!invitations ? (
        <p className="cx-sub" role="status">
          Chưa tải được danh sách lời mời.
        </p>
      ) : invitations.length === 0 ? (
        <p className="cx-sub">Không có lời mời nào đang chờ.</p>
      ) : (
        <div className="cx-tscroll">
          <table className="cx-tbl">
            <thead>
              <tr>
                <th scope="col">Email</th>
                <th scope="col">Vai trò</th>
                <th scope="col">Người mời</th>
                <th scope="col">Hết hạn</th>
              </tr>
            </thead>
            <tbody>
              {invitations.map((invitation) => (
                <tr key={invitation.invitation_id}>
                  <td>{invitation.email}</td>
                  <td>
                    <span className="cx-role">
                      {membershipRoleLabel(invitation.role)}
                    </span>
                  </td>
                  <td>{invitation.invited_by_username}</td>
                  <td className="cx-num">{date(invitation.expires_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function canListMembers(organization: OrganizationMembership) {
  return (
    organization.status === "active" &&
    ["owner", "admin"].includes(organization.membershipRole)
  );
}

export function MembersBody({ organizationId }: { organizationId: string }) {
  const { roster, organization, loading } = useConsoleOrganization(
    organizationId,
    (item) => !isSandboxOrganization(item.id)
  );
  const allowed = !!organization && canListMembers(organization);
  const { data, loading: membersLoading } = useDpopJson<
    List<OrganizationMember>
  >(
    allowed
      ? `/app/api/organizations/${encodeURIComponent(organizationId)}/members`
      : null
  );
  if (loading) return null;
  if (!roster) return <RosterUnavailable />;
  if (!organization) return null;
  const members = data?.data?.items;

  return (
    <ConsoleShell
      description="Ai có thể xem usage, tạo key và quản lý Organization này."
      organization={organization}
      roster={roster}
      section="members"
      title="Thành viên"
    >
      {!allowed ? (
        <div className="cx-card cx-mb">
          <p className="cx-sub">
            Chỉ owner và admin của Organization đang hoạt động xem được danh
            sách thành viên. Vai trò của bạn:{" "}
            <b>{membershipRoleLabel(organization.membershipRole)}</b>.
          </p>
        </div>
      ) : (
        <>
          <InviteForm organizationId={organization.id} />
          <div className="cx-card cx-mb">
            <div className="cx-chead">
              <h2>Thành viên</h2>
              {members && (
                <span className="cx-pill cx-pill--soft-ok">
                  {members.length}
                </span>
              )}
            </div>
            {membersLoading ? null : members ? (
              <MemberTable members={members} />
            ) : (
              <p className="cx-sub" role="status">
                Chưa tải được danh sách thành viên.
              </p>
            )}
            {data?.data?.next_cursor && (
              <p className="cx-src">Đang hiện 100 thành viên đầu tiên.</p>
            )}
          </div>
          <Invitations organizationId={organization.id} />
        </>
      )}
      <div className="cx-card">
        <h2>Vai trò</h2>
        <dl className="cx-kv" style={{ marginTop: 12 }}>
          {MEMBER_ROLES.map((role) => (
            <div key={role} style={{ display: "contents" }}>
              <dt>{membershipRoleLabel(role)}</dt>
              <dd>{ROLE_DUTIES[role]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </ConsoleShell>
  );
}
