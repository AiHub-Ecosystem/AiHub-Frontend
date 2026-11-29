export const WRITING_TRIAL_PATH = "/v2/ielts/writing/task2/grade";
export const WRITING_VERSION_HEADER = "X-Demo-Writing-Version";

export type WritingTrialGrant = {
  api_key: string;
  user_id: string;
  expires_at: string;
};

export function readWritingTrialGrant(payload: unknown) {
  if (
    !payload ||
    typeof payload !== "object" ||
    !("data" in payload) ||
    !payload.data ||
    typeof payload.data !== "object"
  )
    return null;

  const { api_key, user_id, expires_at } = payload.data as Partial<
    Record<keyof WritingTrialGrant, unknown>
  >;
  if (
    typeof api_key !== "string" ||
    api_key.length !== 57 ||
    !/^aihub_sandbox_[0-9A-Za-z]{43}$/.test(api_key) ||
    typeof user_id !== "string" ||
    user_id.length !== 36 ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user_id) ||
    typeof expires_at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T/.test(expires_at) ||
    !Number.isFinite(Date.parse(expires_at))
  )
    return null;

  return { api_key, user_id, expires_at };
}
