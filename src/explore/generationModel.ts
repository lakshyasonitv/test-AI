import type { AppModel, AuthOutcome, AuthStep, Element, PageModel } from "../schema/appModel.js";
import { isEnvValueRef, kindOfEnvVar } from "../stages/credentials.js";
import type { SiteModel } from "./siteModel.js";
import { digestOf } from "./testPlan.js";
import { screenNames } from "./screenName.js";
import { onByDefault } from "../llm/agentFlags.js";

export const newTestSiteMapEnabled = () => onByDefault("NEW_TEST_SITE_MAP_ENABLED");

const sameOrigin = (url: string, origin: string): boolean => {
  try { return new URL(url).origin === origin; } catch { return false; }
};

/** Reuse only the login targets recorded by exploration. No stored fill values enter the model. */
function recordedLogin(model: SiteModel): AuthOutcome | undefined {
  const { map } = model;
  const login = map.signIn;
  if (!login || !sameOrigin(login.loginUrl, map.scope.origin)) return undefined;
  const landing = map.entries.find(e => e.requiresSignIn && e.from === null && sameOrigin(e.route, map.scope.origin))
    ?? map.entries.find(e => e.requiresSignIn && sameOrigin(e.route, map.scope.origin));
  if (!landing) return undefined;
  const loginSteps: AuthStep[] = [];
  for (const step of login.steps) {
    if (step.action === "navigate" && step.target?.url === login.loginUrl && !loginSteps.length) continue;
    const css = step.target?.css;
    if (!css) return undefined;
    if (step.action === "fill") {
      const credential = kindOfEnvVar(isEnvValueRef(step.value));
      if (!credential) return undefined;
      loginSteps.push({ action: "fill", css, credential });
    } else if (step.action === "click") {
      loginSteps.push({ action: "click", css });
    } else if (step.action === "press" && step.value === "Enter") {
      loginSteps.push({ action: "press", css, key: "Enter" });
    } else {
      return undefined;
    }
  }
  const user = loginSteps.findIndex(step => step.credential === "username");
  const password = loginSteps.findIndex(step => step.credential === "password");
  if (user < 0 || password <= user || !loginSteps.slice(password + 1).some(step => step.action === "click" || step.action === "press")) return undefined;
  return { status: "authenticated", loginUrl: login.loginUrl, loginSteps, url: landing.route, detail: "Sign-in recorded in the saved site map." };
}

/** Translate recorded facts into the existing generation model while keeping the map's route and gap context. */
export function generationModelFromMap(model: SiteModel, origin: string): AppModel | undefined {
  const { map, login, revision } = model;
  if (map.scope.origin !== origin) return undefined;
  const auth = login === "signed-in" ? recordedLogin(model) : undefined;
  if (login === "signed-in" && !auth) return undefined;
  const pages = new Map<string, PageModel>();
  const names = screenNames(map);
  for (const entry of map.entries) {
    if ((entry.status ?? 0) >= 400 || !sameOrigin(entry.route, origin) || (login === "visitor" && entry.requiresSignIn)) continue;
    const title = names.get(entry.id)?.name || entry.label;
    const page = pages.get(entry.route) ?? { url: entry.route, title, concepts: [], elements: [] };
    if (title && !page.concepts.includes(title)) page.concepts.push(title);
    const elements: Element[] = [
      ...entry.controls.filter(c => c.name && c.enabled !== false)
        .map(c => ({ role: c.role, name: c.name, enabled: true, pageSection: c.region })),
      ...entry.fields.filter(f => f.name).map(f => ({ role: f.role, name: f.name })),
      ...entry.heads.filter(Boolean).map(name => ({ role: "heading", name })),
    ];
    for (const el of elements) {
      if (!page.elements.some(e => e.role === el.role && e.name === el.name)) page.elements.push(el);
    }
    pages.set(entry.route, page);
  }
  if (![...pages.values()].some(page => page.url !== auth?.loginUrl && page.elements.length)) return undefined;
  return {
    baseUrl: origin,
    pages: [...pages.values()],
    ...(auth ? { auth } : {}),
    savedSiteMap: { revision, login, context: digestOf(model, []) },
  };
}
