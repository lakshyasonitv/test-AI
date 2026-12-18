import { api } from "../../../lib/api";
import { useLoad } from "../../../components/ui";
import { loadHealth } from "../../../lib/identity";

export function ReplayLoginChoice({ projectId, useSaved, onChange }: {
  projectId: string;
  useSaved: boolean;
  onChange: (useSaved: boolean) => void;
}) {
  const { data } = useLoad(`replay-login:${projectId}`, async () => {
    if (!(await loadHealth()).replayProjectLogin) return null;
    return api<{ salesforce: boolean; login: { origin?: string } | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/test-secrets`,
    ).catch(() => null);
  });
  if (!data || data.salesforce) return null;
  const origin = data.login?.origin;
  if (!origin) return <span className="hrow-meta">{data.login
    ? "Ask a project admin to save the test account again to approve its site."
    : "Sign-in uses a one-time login when required."}</span>;
  return <label>
    <input type="checkbox" checked={useSaved} onChange={(e) => onChange(e.target.checked)} />
    Use saved test account for {origin}
  </label>;
}
