import { apiAnswers, editPages, editRequest, editResponse, editScript, pageFails, type Mutant } from "../mutate.js";
import { NORTHWIND_CARD, NORTHWIND_LOGIN } from "./server.js";

/**
 * Northwind breakages, HELD OUT: written from what the library site does (catalogue, sign-in, loans and renewals, the three-step
 * room reservation), never tuned against the explorer's suggestions or against Greenleaf's results.
 */
const DIR = new URL("./", import.meta.url);
const reserve = (from: string, to: string) => (h: Parameters<Mutant["wrap"]>[0]) => editScript(h, DIR, "reserve.js", from, to);

export const NORTHWIND_MUTANTS: Mutant[] = [
  { id: "nw-opening-hours-500", label: "Opening hours page returns 500", feature: "opening hours page",
    wrap: (h) => pageFails(h, "/opening-hours") },
  { id: "nw-renew-api-500", label: "Renewing a loan: the renew API returns 500", feature: "loan renewal",
    wrap: (h) => apiAnswers(h, "/api/renew", { error: "Server error" }, 500) },
  { id: "nw-renew-weeks-ignored", label: "Renewal succeeds but the due date does not move", feature: "loan renewal due date",
    wrap: (h) => editRequest(h, "/api/renew", (b) => JSON.stringify({ ...JSON.parse(b), weeks: "0" })) },
  { id: "nw-card-unchecked", label: "Reservation accepts any library card number", feature: "reservation card check",
    wrap: (h) => editRequest(h, "/api/reservations", (b) => JSON.stringify({ ...JSON.parse(b), card: NORTHWIND_CARD })) },
  { id: "nw-confirm-despite-failure", label: "Reservation API fails but the page still shows a confirmation", feature: "reservation confirmation",
    probe: "/static/reserve.js",
    wrap: (h) => reserve('if (!x.ok) { $("card-problem").textContent = x.d.error; return; }', "")(apiAnswers(h, "/api/reservations", { error: "Server error" }, 500)) },
  { id: "nw-room-not-required", label: "Reservation can move on without choosing a room", feature: "reservation required fields",
    probe: "/static/reserve.js",
    wrap: reserve('if (picked("room")) show("slot");', 'show("slot");') },
  { id: "nw-slot-message-removed", label: "No message when no time slot is chosen", feature: "reservation validation messages",
    probe: "/static/reserve.js",
    wrap: reserve('"Pick a time slot"', '""') },
  { id: "nw-access-text-not-required", label: "Accessibility needs can be ticked and left blank", feature: "reservation conditional field",
    probe: "/static/reserve.js",
    wrap: reserve('if (access.checked && $("access-text").value.trim() === "")', "if (false)") },
  { id: "nw-summary-wrong", label: "Reservation summary leaves out the time slot", feature: "reservation summary",
    probe: "/static/reserve.js",
    wrap: reserve('picked("room") + ", " + picked("slot")', 'picked("room")') },
  { id: "nw-catalogue-link-wrong", label: "The Catalogue menu link goes to Opening hours", feature: "primary navigation",
    probe: "/",
    wrap: (h) => editPages(h, '<a href="/catalogue">Catalogue</a>', '<a href="/opening-hours">Catalogue</a>') },
  { id: "nw-book-author-wrong", label: "A title page shows the wrong author line", feature: "title detail page",
    probe: "/catalogue/science/physics/feynman-lectures",
    wrap: (h) => editResponse(h, (p) => p.startsWith("/catalogue/science/physics/"), (t) => t.replace("<p>by ", "<p>by Anon. "))  },
  { id: "nw-signin-any-passphrase", label: "Sign-in accepts a wrong passphrase", feature: "reader sign-in",
    wrap: (h) => editRequest(h, "/signin", (b) => { const f = new URLSearchParams(b); f.set("passphrase", NORTHWIND_LOGIN.password); return f.toString(); }) },
];
