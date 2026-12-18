import { randomUUID } from "node:crypto";
import { cookie, esc, html, json, redirect, safeNext, send, serveStatic, type Handler } from "../kit.js";

/** Fake test data. None of these are real credentials or card numbers. */
export const NORTHWIND_LOGIN = { user: "reader@northwind.test", password: "stacks-test-77" };
export const NORTHWIND_CARD = "NW-4471-0092";

type Book = { slug: string; title: string; author: string };
const BOOKS: Book[] = [
  { slug: "feynman-lectures", title: "Six Easy Pieces", author: "R. Feynman" },
  { slug: "optics-primer", title: "A Primer of Optics", author: "E. Hale" },
];
const ARTS: Book[] = [{ slug: "colour-theory", title: "Colour Theory Basics", author: "M. Ortega" }];
const ROOMS = ["Study room A", "Study room B", "Seminar room"];
const SLOTS = ["Mon 09:00-10:00", "Mon 10:00-11:00", "Tue 14:00-15:00"];
const PHYSICS_PAGES = 10;
const DIR = new URL("./", import.meta.url);

function layout(title: string, body: string, scripts = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Northwind Library Services</title><link rel="stylesheet" href="/static/site.css"></head><body>
<header class="masthead"><a class="brand" href="/">Northwind Library Services</a>
<nav aria-label="Primary"><ul><li><a href="/catalogue">Catalogue</a></li><li><a href="/reserve">Reserve a room</a></li><li><a href="/opening-hours">Opening hours</a></li></ul></nav>
<div class="profile"><button type="button" id="profile-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="profile-menu">Profile</button>
<ul id="profile-menu" role="menu" hidden>
<li role="none"><button type="button" role="menuitem" data-go="/account/loans">My loans</button></li>
<li role="none"><button type="button" role="menuitem" data-go="/account/preferences">Preferences</button></li>
<li role="none"><form method="post" action="/signout"><button type="submit" role="menuitem">Sign out</button></form></li>
</ul></div></header>
<div class="content" id="content">${body}</div>
<footer class="colophon"><p>Northwind Library Services. Books, study rooms and quiet.</p><p>Ask a librarian: ask@northwind.test</p></footer>
<script src="/static/app.js"></script>${scripts}</body></html>`;
}

const bookList = (base: string, bs: Book[]): string =>
  `<ul>${bs.map((b) => `<li><a href="${base}/${b.slug}">${esc(b.title)}</a> by ${esc(b.author)}</li>`).join("")}</ul>`;

export function northwind(): Handler {
  const sessions = new Map<string, string>();
  const reservations: { id: string; user: string; room: string; slot: string; access: string }[] = [];
  const loans = [
    { id: "L1", title: "Six Easy Pieces", due: "2027-01-12" },
    { id: "L2", title: "A Primer of Optics", due: "2027-01-19" },
  ];
  let nextRes = 201;

  return (req, res, url, body) => {
    const path = url.pathname;
    if (serveStatic(DIR, res, url)) return;
    const user = sessions.get(cookie(req, "nw_session") ?? "");
    const guard = (): boolean => {
      if (user) return false;
      redirect(res, `/signin?return_to=${encodeURIComponent(path + url.search)}`);
      return true;
    };

    if (path === "/") return html(res, layout("Welcome", `<h1>Welcome to Northwind</h1><p>Browse our shelves or reserve a study room from the menu above.</p>`));
    if (path === "/opening-hours") return html(res, layout("Opening hours", `<h1>Opening hours</h1><p>Monday to Friday, 9am to 6pm.</p>`));
    if (path === "/signin") {
      const back = safeNext(req.method === "POST" ? new URLSearchParams(body).get("return_to") : url.searchParams.get("return_to"), "/");
      let problem = "";
      if (req.method === "POST") {
        const f = new URLSearchParams(body);
        if (f.get("username") === NORTHWIND_LOGIN.user && f.get("passphrase") === NORTHWIND_LOGIN.password) {
          const token = randomUUID();
          sessions.set(token, NORTHWIND_LOGIN.user);
          return redirect(res, back, { "set-cookie": `nw_session=${token}; Path=/; HttpOnly; SameSite=Lax` });
        }
        problem = `<p role="alert">Those details do not match a reader account.</p>`;
      }
      return html(res, layout("Reader sign-in", `<h1>Reader sign-in</h1>${problem}<form method="post" action="/signin"><input type="hidden" name="return_to" value="${esc(back)}"><label for="username">Reader email</label><input id="username" name="username" type="text" autocomplete="username"><label for="passphrase">Passphrase</label><input id="passphrase" name="passphrase" type="password" autocomplete="current-password"><button class="action" type="submit">Enter</button></form>`), problem ? 401 : 200);
    }
    if (path === "/signout" && req.method === "POST") {
      sessions.delete(cookie(req, "nw_session") ?? "");
      return redirect(res, "/", { "set-cookie": "nw_session=; Path=/; Max-Age=0" });
    }
    if (path === "/catalogue") return html(res, layout("Catalogue", `<h1>Catalogue</h1><ul><li><a href="/catalogue/science">Science</a></li><li><a href="/catalogue/arts">Arts</a></li></ul>`));
    if (path === "/catalogue/science") return html(res, layout("Science", `<h1>Science</h1><ul><li><a href="/catalogue/science/physics">Physics</a></li></ul>`));
    if (path === "/catalogue/arts") return html(res, layout("Arts", `<h1>Arts</h1>${bookList("/catalogue/arts", ARTS)}`));
    if (path === "/catalogue/science/physics") {
      const page = Number(url.searchParams.get("page") ?? "1");
      if (!Number.isInteger(page) || page < 1 || page > PHYSICS_PAGES) return html(res, layout("Not found", "<h1>No such page</h1>"), 404);
      const more = page < PHYSICS_PAGES ? `<a href="/catalogue/science/physics?page=${page + 1}">More results</a>` : "";
      return html(res, layout("Physics", `<h1>Physics</h1>${bookList("/catalogue/science/physics", BOOKS)}<p>Results page ${page} of ${PHYSICS_PAGES}</p>${more}`));
    }
    const book = /^\/catalogue\/science\/physics\/([\w-]+)$/.exec(path);
    if (book) {
      const b = BOOKS.find((x) => x.slug === book[1]);
      if (!b) return html(res, layout("Not found", "<h1>No such title</h1>"), 404);
      return html(res, layout(b.title, `<h1>${esc(b.title)}</h1><p>by ${esc(b.author)}</p><p>Shelf mark 530.${b.slug.length}. 2 copies in the stacks.</p>`));
    }
    if (path === "/account/preferences") {
      if (guard()) return;
      return html(res, layout("Preferences", `<h1>Preferences</h1><p>No preferences to set.</p>`));
    }
    if (path === "/account/loans") {
      if (guard()) return;
      const rows = loans.map((l) => `<tr><td>${esc(l.title)}</td><td id="loan-due-${l.id}">${l.due}</td><td><button type="button" class="action plain" data-renew="${l.id}" data-title="${esc(l.title)}">Renew</button></td></tr>`).join("");
      const mine = reservations.filter((r) => r.user === user);
      return html(res, layout("My loans", `<h1>My loans</h1><p id="renew-status" role="status"></p><table><thead><tr><th>Title</th><th>Due</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Room reservations</h2>${mine.length ? `<ul>${mine.map((r) => `<li>${r.id}: ${esc(r.room)}, ${esc(r.slot)}</li>`).join("")}</ul>` : "<p>No reservations.</p>"}
<div role="dialog" aria-modal="true" aria-labelledby="renew-title" id="renew-dialog" hidden><h2 id="renew-title">Renew <span id="renew-title-text"></span></h2>
<form id="renew-form"><label for="renew-weeks">Renew for</label><select id="renew-weeks"><option value="2">2 weeks</option><option value="4">4 weeks</option></select><br><button class="action" type="submit">Confirm renewal</button> <button type="button" class="action plain" id="renew-cancel">Cancel</button></form></div>`));
    }
    if (path === "/api/renew" && req.method === "POST") {
      if (!user) return json(res, { error: "Sign in first" }, 401);
      const d = JSON.parse(body) as { id: string; weeks: string };
      const loan = loans.find((l) => l.id === d.id);
      if (!loan) return json(res, { error: "No such loan" }, 404);
      const due = new Date(`${loan.due}T00:00:00Z`);
      due.setUTCDate(due.getUTCDate() + Number(d.weeks) * 7);
      loan.due = due.toISOString().slice(0, 10);
      return json(res, { due: loan.due });
    }
    if (path === "/reserve") {
      if (guard()) return;
      const radios = (name: string, vals: string[]): string => vals.map((v, i) => `<label class="check"><input type="radio" name="${name}" value="${v}" id="${name}-${i}"> ${v}</label>`).join("");
      return html(res, layout("Reserve a room", `<h1>Reserve a room</h1>
<ol class="stepper" aria-label="Reservation steps"><li id="stage-room" aria-current="step">Room</li><li id="stage-slot">Time slot</li><li id="stage-confirm">Confirm</li></ol>
<section id="pane-room" aria-labelledby="h-room"><h2 id="h-room" tabindex="-1">Choose a room</h2><fieldset><legend>Room</legend>${radios("room", ROOMS)}</fieldset><p class="problem" id="room-problem"></p><button type="button" class="action" id="room-next">Next</button></section>
<section id="pane-slot" aria-labelledby="h-slot" hidden><h2 id="h-slot" tabindex="-1">Pick a time slot</h2><fieldset><legend>Time slot</legend>${radios("slot", SLOTS)}</fieldset><p class="problem" id="slot-problem"></p>
<label class="check"><input type="checkbox" id="needs-access"> Accessibility needs</label>
<div id="access-wrap" hidden><label for="access-text">Describe your accessibility needs</label><textarea id="access-text" rows="3"></textarea><p class="problem" id="access-problem"></p></div>
<button type="button" class="action plain" id="slot-back">Back</button> <button type="button" class="action" id="slot-next">Next</button></section>
<section id="pane-confirm" aria-labelledby="h-confirm" hidden><h2 id="h-confirm" tabindex="-1">Confirm your reservation</h2><p id="summary"></p>
<label for="card">Library card number</label><input id="card" type="text" autocomplete="off"><p class="problem" id="card-problem"></p>
<button type="button" class="action plain" id="confirm-back">Back</button> <button type="button" class="action" id="reserve-submit">Reserve room</button></section>
<section id="pane-done" hidden><h2 tabindex="-1">Done</h2><p id="reserved" role="status"></p></section>`, `<script src="/static/reserve.js"></script>`));
    }
    if (path === "/api/reservations" && req.method === "POST") {
      if (!user) return json(res, { error: "Sign in first" }, 401);
      const d = JSON.parse(body) as { room: string; slot: string; card: string; access: string };
      if (d.card !== NORTHWIND_CARD) return json(res, { error: "Library card number not recognised" }, 402);
      if (!ROOMS.includes(d.room) || !SLOTS.includes(d.slot)) return json(res, { error: "Choose a room and slot" }, 400);
      const id = `R-${nextRes++}`;
      reservations.push({ id, user, room: d.room, slot: d.slot, access: d.access });
      return json(res, { id });
    }
    send(res, 404, "text/html", layout("Not found", "<h1>Page not found</h1>"));
  };
}
