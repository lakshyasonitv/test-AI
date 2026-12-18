import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * The offline benchmark's own pages, served in-process on 127.0.0.1. Copied from the general agent's
 * test fixtures (tests/generalAgent.test.ts) so the benchmark does not depend on a test file. Each page
 * reads ?twin=<kind> and breaks itself on purpose: "missing" never shows the confirmation, "error"
 * shows a failure after submit, "wrong" shows a different value, "both" shows the confirmation and an
 * error side by side, "http500" answers the submit with a failing status.
 */
const INTAKE = `<!doctype html><html lang="en"><head><title>Intake</title><style>.sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0,0,0,0)}</style></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var data = {}; var app = document.getElementById("app");
function field(label, id, type) { return '<div><label for="' + id + '">' + label + '</label><input id="' + id + '" type="' + type + '" required aria-required="true"></div>'; }
function step1() {
  app.innerHTML = '<h1>Applicant details</h1><form novalidate id="f1">' + field("Full name", "n", "text") + field("Email address", "e", "email") + field("Phone number", "p", "tel") + '<button type="submit">Next</button></form>';
  document.getElementById("f1").onsubmit = function (ev) { ev.preventDefault(); data = { e: document.getElementById("e").value.trim() }; step2(); };
}
function step2() {
  app.innerHTML = '<h1>Upload and submit</h1><form novalidate id="f2"><label for="f">Supporting document</label><input id="f" class="sr" type="file" accept=".pdf,.png"><button type="button">Select file</button><button type="submit">Submit</button></form>';
  document.getElementById("f2").onsubmit = function (ev) {
    ev.preventDefault();
    var file = document.getElementById("f").files[0];
    fetch("/api/submit" + (twin === "http500" ? "?fail=1" : ""), { method: "POST", body: file.name }).then(function () {
      if (twin === "missing") return;
      if (twin === "error") { app.insertAdjacentHTML("beforeend", '<p role="alert">Submission failed. Please try again.</p>'); return; }
      app.innerHTML = '<h1>Thanks, we have your application</h1><p>Email ' + (twin === "wrong" ? "qa+someone-else@example.com" : data.e) + '</p>';
      if (twin === "both") app.insertAdjacentHTML("beforeend", '<p role="alert">Payment failed. Try again.</p>');
      if (twin === "beacon") fetch("/api/analytics", { method: "POST", body: "x" });
    });
  };
}
step1();
</script></body></html>`;

const BOOKING = `<!doctype html><html lang="en"><head><title>Booking</title></head><body><main id="app">
<h1>Book a stay</h1><form id="f" novalidate>
<label for="d">Start date</label><input id="d" type="date">
<button type="button" role="combobox" aria-label="Country" aria-haspopup="listbox" aria-expanded="false" id="c">Choose a country</button>
<ul role="listbox" id="l" hidden style="list-style:none"><li role="option">Canada</li><li role="option">Norway</li></ul>
<fieldset><legend>Plan</legend><label><input type="radio" name="plan" value="Basic" required> Basic</label><label><input type="radio" name="plan" value="Premium" required> Premium</label></fieldset>
<button type="submit">Book</button></form></main>
<script>
var c = document.getElementById("c"), l = document.getElementById("l");
c.onclick = function () { l.hidden = !l.hidden; };
l.onclick = function (e) { if (e.target.getAttribute("role") === "option") { c.textContent = e.target.textContent; l.hidden = true; } };
document.getElementById("f").onsubmit = function (ev) {
  ev.preventDefault();
  var twin = new URLSearchParams(location.search).get("twin");
  var plan = document.querySelector("input[name=plan]:checked");
  var country = twin === "wrong" ? "Chile" : c.textContent;
  if (twin === "error") { document.getElementById("app").insertAdjacentHTML("beforeend", '<p role="alert">Booking failed. Try again.</p>'); return; }
  if (twin === "missing") return;
  document.getElementById("app").innerHTML = '<h1>Booking saved</h1><p role="status" aria-label="Summary">Country: ' + country + ' Plan: ' + (plan ? plan.value : "none") + ' Start: ' + document.getElementById("d").value + '</p>';
};
</script></body></html>`;

const SHOP = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var app = document.getElementById("app");
function login() {
  app.innerHTML = '<h1>Shop login</h1><form id="lf"><label for="u">Username</label><input id="u"><label for="pw">Password</label><input id="pw" type="password"><button type="submit" id="go">Log in</button></form>';
  document.getElementById("lf").onsubmit = function (e) { e.preventDefault(); products(); };
}
function products() { history.pushState({}, "", "/inventory"); app.innerHTML = '<h1>Products</h1><p>Backpack $29.99</p><button class="add" hidden>Add to cart</button><button class="add">Add to cart</button><p>Bike light $9.99</p><button class="add">Add to cart</button> <a href="#" id="cart">Cart</a>';
  document.querySelectorAll(".add")[1].onclick = function () { document.getElementById("cart").textContent = "Cart 1"; document.getElementById("cart").setAttribute("aria-label", "Cart 1"); };
  document.getElementById("cart").onclick = function (e) { e.preventDefault(); cart(); }; }
function cart() { history.pushState({}, "", "/cart"); app.innerHTML = '<h1>Your cart</h1><p>Backpack $29.99</p><button id="co">Checkout</button>'; document.getElementById("co").onclick = info; }
function info() { history.pushState({}, "", "/checkout-step-one"); app.innerHTML = '<h1>Your information</h1><form id="inf" novalidate><label for="fn">First name</label><input id="fn" required><label for="ln">Last name</label><input id="ln" required><label for="zp">Zip code</label><input id="zp" required><button type="submit">Continue</button></form>';
  document.getElementById("inf").onsubmit = function (e) { e.preventDefault(); overview(); }; }
function overview() { history.pushState({}, "", "/checkout-step-two"); app.innerHTML = '<h1>Overview</h1><p role="status" aria-label="Order total">Total: $' + (twin === "wrong" ? "39.99" : "29.99") + '</p><form id="ov"><button type="submit">Finish</button></form>';
  document.getElementById("ov").onsubmit = function (e) { e.preventDefault();
    if (twin === "missing") return;
    if (twin === "error") { app.insertAdjacentHTML("beforeend", '<p role="alert">Payment could not be processed.</p>'); return; }
    history.pushState({}, "", "/checkout-complete"); app.innerHTML = '<h1>Thank you for your order</h1><p role="status" aria-label="Order total">Total: $' + (twin === "wrong" ? "39.99" : "29.99") + '</p>'; }; }
login();
</script></body></html>`;

/** A dropdown with no ARIA roles at all: divs only. Sprint 2b is meant to make this one passable. */
const ROLELESS = `<!doctype html><html lang="en"><head><title>Profile</title></head><body><main id="app">
<h1>Profile</h1><form id="f" novalidate><div id="st" class="dd" tabindex="0">Select a state</div>
<div id="menu" hidden><div class="o">Texas</div><div class="o">Oregon</div></div>
<button type="submit">Save profile</button></form></main>
<script>
var st = document.getElementById("st"), menu = document.getElementById("menu");
st.onclick = function () { menu.hidden = !menu.hidden; };
menu.onclick = function (e) { if (e.target.className === "o") { st.textContent = e.target.textContent; menu.hidden = true; } };
document.getElementById("f").onsubmit = function (ev) {
  ev.preventDefault();
  var twin = new URLSearchParams(location.search).get("twin");
  if (twin === "missing") return;
  document.getElementById("app").innerHTML = "<h1>Profile saved</h1><p role=\\"status\\" aria-label=\\"Summary\\">State: " + (twin === "wrong" ? "Alaska" : st.textContent) + "</p>";
};
</script></body></html>`;

/** Sprint 3a twins. A hash-routed shop (home, cart, checkout, done): each twin changes only what Confirm does, or what the first screen shows. */
const SPA = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Spa</title></head><body><main id="app"></main>
<script>
var twin = new URLSearchParams(location.search).get("twin");
var app = document.getElementById("app");
function view() {
  var h = location.hash || "#home";
  if (twin === "first") {
    app.innerHTML = '<h1>Order received!</h1><button type="button" id="c">Confirm</button>';
    document.getElementById("c").onclick = function () { app.innerHTML = '<h1>Order received!</h1><p>Order SM-1042</p>'; };
  } else if (h === "#home") {
    app.innerHTML = '<h1>Welcome</h1><button type="button" id="g">Go to cart</button>';
    document.getElementById("g").onclick = function () { location.hash = "#cart"; };
  } else if (h === "#cart") {
    app.innerHTML = '<h1>Your cart</h1><button type="button" id="k">Checkout</button>';
    document.getElementById("k").onclick = function () { location.hash = "#checkout"; };
  } else if (h === "#checkout") {
    app.innerHTML = '<h1>Pay here</h1><button type="button" id="c">Confirm</button>';
    document.getElementById("c").onclick = function () {
      if (twin === "hindi") app.insertAdjacentHTML("beforeend", '<p class=err>6 अंक का पिनकोड डालें।</p>');
      else if (twin === "pin") app.insertAdjacentHTML("beforeend", '<p class=err>इस पिनकोड पर अभी डिलीवरी नहीं होती।</p>');
      else if (twin === "plain") app.insertAdjacentHTML("beforeend", '<div>₹136 more to order</div>');
      else location.hash = "#done";
    };
  } else app.innerHTML = '<h1>Order received!</h1><p>Order SM-1042</p><p>Thank you for shopping with us</p>';
}
window.onhashchange = view; view();
</script></body></html>`;

/** A delivery form. The PIN is in the goal, or the placeholder shows one (?ph=), or the twin gives it no PIN anywhere (?ph=e.g. city). */
const DELIVERY = `<!doctype html><html lang="en"><head><title>Delivery</title></head><body><main><h1>Delivery</h1><form id="f" novalidate>
<label for="pin">PIN code</label><input id="pin" name="pin" maxlength="6">
<button type="submit">Save address</button></form></main>
<script>document.getElementById("pin").placeholder = new URLSearchParams(location.search).get("ph") || "302017";
document.getElementById("f").onsubmit = function (e) { e.preventDefault();
 document.querySelectorAll(".err").forEach(function (n) { n.remove(); });
 var m = document.querySelector("main");
 if (/^302\\d{3}$/.test(document.getElementById("pin").value)) m.insertAdjacentHTML("beforeend", "<h2>Address saved</h2>");
 else m.insertAdjacentHTML("beforeend", '<p class="err">We do not deliver there</p>'); };</script></body></html>`;

/** A stepper. The twin's "+" does nothing. */
const BASKET = `<!doctype html><html lang="en"><head><title>Basket</title></head><body><main><h1>Basket</h1><article><span id="c">0</span> items <button id="p" type="button">+</button></article></main>
<script>var k = 0;
if (new URLSearchParams(location.search).get("twin") !== "dead") document.getElementById("p").onclick = function () { document.getElementById("c").textContent = ++k; };</script></body></html>`;

/** A page that is only a sign-in wall: the agent must stop and wait for a person, never try to get past it. */
const WALL = `<!doctype html><html lang="en"><head><title>Sign in</title></head><body><main>
<h1>Sign in to continue</h1><form id="f"><label for="u">Email</label><input id="u" type="email"><label for="pw">Password</label><input id="pw" type="password"><button type="submit">Sign in</button></form></main>
<script>document.getElementById("f").onsubmit = function (e) { e.preventDefault(); };</script></body></html>`;

export const pages = { intake: INTAKE, booking: BOOKING, shop: SHOP, roleless: ROLELESS, wall: WALL, spa: SPA, delivery: DELIVERY, basket: BASKET } as const;
export type PageName = keyof typeof pages;

/** Serves the pages (by first path segment) and answers every POST like the test server did. Port 0: never a fixed port. */
export async function serveFixtures(): Promise<{ base: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.method === "POST") { req.resume(); res.statusCode = /fail=1|analytics/.test(req.url ?? "") ? 500 : 200; res.end("ok"); return; }
    const name = (req.url ?? "/").split(/[/?]/)[1] as PageName;
    res.setHeader("content-type", "text/html");
    res.end(pages[name] ?? pages.intake);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
