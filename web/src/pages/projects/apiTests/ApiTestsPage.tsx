import { ErrorNote, Loading, useLoad } from "../../../components/ui";
import { loadLibrary, shortProjectName } from "../../../lib/library";
import { go } from "../../../lib/router";
import { canAuthorSuites, canManageProjects, useMe } from "../../../lib/useMe";
import { Wrap } from "../components/Wrap";
import { ApiTestsTab } from "./ApiTestsTab";
import { isSalesforceBaseUrl } from "./logic";
import { HttpTestsTab } from "../httpTests/HttpTestsTab";
import { useApiTests } from "../../../lib/useApiTests";
import { useHttpApiTests } from "../../../lib/useHttpApiTests";
import "../../../styles/library.css";

const LAST = "tb-api-project";

/** "API testing" in the main menu: choose a project, then the same screen as that project's API tests tab (Salesforce org tests, or HTTP tests for any other website). */
export function ApiTestsPage({ projectId }: { projectId: string }) {
  const me = useMe();
  const sfOn = useApiTests();
  const httpOn = useHttpApiTests();
  const { data, error, loading } = useLoad("api-tests-projects", loadLibrary);
  if (loading) return <Wrap><Loading /></Wrap>;
  if (error) return <Wrap><ErrorNote error={error} /></Wrap>;
  const projects = data!.projects;
  const want = projectId || localStorage.getItem(LAST) || "";
  const p = projects.find((x) => x.id === want) ?? (projects.length === 1 ? projects[0] : undefined);
  const choose = (id: string) => { if (id) { localStorage.setItem(LAST, id); go(`#/api/${encodeURIComponent(id)}`); } };
  return (
    <Wrap>
      <div data-dash="head">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-head-title">API testing</h1>
          <p className="tagline">Send real requests to a website's API or a Salesforce org, without a browser, and see exactly what was sent and what came back.</p>
        </div>
      </div>
      <div data-dash="card">
        <div data-dash="card-head"><h2>Project</h2></div>
        {projects.length ? (
          <>
            <label htmlFor="rx-api-project" className="hrow-meta">Which project?</label>{" "}
            <select id="rx-api-project" className="team-select" style={{ maxWidth: "100%" }} value={p?.id ?? ""} onChange={(e) => choose(e.target.value)}>
              {!p && <option value="">Choose a project…</option>}
              {projects.map((x) => <option key={x.id} value={x.id}>{shortProjectName(x.name)}</option>)}
            </select>
          </>
        ) : <div className="tree-empty" style={{ padding: "12px 4px" }}>No project yet. <a href="#/projects">Make one</a> with the website's address, then come back.</div>}
        <div className="hrow-meta" style={{ marginTop: 8 }}>A Salesforce project tests the org's own API. Any other project tests its website's API from requests you type, paste as cURL or import from Postman.</div>
      </div>
      {p && (isSalesforceBaseUrl(p.baseUrl)
        ? (sfOn ? <ApiTestsTab key={p.id} projectId={p.id} baseUrl={p.baseUrl || ""} canAuthor={canAuthorSuites(me, data!.unavailable)} />
          : <p className="hrow-meta">API tests for Salesforce orgs are not turned on on this server.</p>)
        : (httpOn ? <HttpTestsTab key={p.id} projectId={p.id} baseUrl={p.baseUrl || ""} canAuthor={canAuthorSuites(me, data!.unavailable)} canManage={canManageProjects(me, data!.unavailable)} />
          : <p className="hrow-meta">API tests for other websites are not turned on on this server.</p>))}
    </Wrap>
  );
}
