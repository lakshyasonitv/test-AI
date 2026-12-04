import { randomUUID } from "node:crypto";
import { cookie, esc, html, json, redirect, safeNext, send, serveStatic, type Handler } from "../kit.js";

/** Fake test data. None of these are real credentials, codes or card numbers. */
export const GREENLEAF_LOGIN = { user: "shopper@greenleaf.test", password: "leaf-test-1234" };
export const GREENLEAF_COUPON = "FRESH10";
export const GREENLEAF_SANDBOX_CARD = "4242 4242 4242 4242";
export const GREENLEAF_KNOWN_PIN = "560001";

type Product = { slug: string; name: string; price: number; category: string };
const PRODUCTS: Record<string, Product> = Object.fromEntries(
  ([
    ["orange-1kg", "Oranges, 1 kg", 4, "citrus"],
    ["lemon-500g", "Lemons, 500 g", 3, "citrus"],
    ["apple-1kg", "Apples, 1 kg", 5, "fruits"],
    ["milk-1l", "Whole milk, 1 L", 2.5, "dairy"],
    ["yogurt-500g", "Plain yogurt, 500 g", 3.2, "dairy"],
  ] as const).map(([slug, name, price, category]) => [slug, { slug, name, price, category }]),
);
const DAIRY_PAGES = 20;
const DIR = new URL("./", import.meta.url);

const money = (n: number): string => `$${n.toFixed(2)}`;
const productList = (ps: Product[]): string =>
  `<ul class="cards">${ps.map((p) => `<li><a href="/p/${p.slug}">${esc(p.name)}</a><p>${money(p.price)}</p></li>`).join("")}</ul>`;

function layout(title: string, body: string, scripts = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - Greenleaf Grocer</title><link rel="stylesheet" href="/static/site.css"></head><body>
<header class="site-header"><a class="logo" href="/">Greenleaf Grocer</a>
<form role="search" action="/search" method="get"><label class="sr" for="q">Search products</label><input id="q" name="q" type="search" placeholder="Search groceries"><button type="submit">Search</button></form>
<nav aria-label="Categories"><ul><li><a href="/c/fruits">Fruits</a></li><li><a href="/c/dairy">Dairy</a></li></ul></nav>
<a href="/checkout" aria-label="Cart">Cart <span class="badge" id="cart-badge">0</span></a>
<div class="menu"><button type="button" id="account-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="account-menu">Account</button>
<ul id="account-menu" role="menu" hidden>
<li role="none"><button type="button" role="menuitem" data-go="/account/orders">Orders</button></li>
<li role="none"><button type="button" role="menuitem" data-go="/account/addresses">Addresses</button></li>
<li role="none"><form method="post" action="/logout"><button type="submit" role="menuitem">Sign out</button></form></li>
</ul></div></header>
<main>${body}</main>
<footer class="site-footer"><p>Greenleaf Grocer, a small neighbourhood store. Fresh fruit and dairy, delivered.</p><p>Questions? hello@greenleaf.test</p></footer>
<script src="/static/app.js"></script>${scripts}</body></html>`;
}

const crumbs = (...items: [string, string?][]): string =>
  `<nav aria-label="Breadcrumb"><p>${items.map(([t, href]) => (href ? `<a href="${href}">${esc(t)}</a>` : esc(t))).join(" / ")}</p></nav>`;

/** `broken: "coupon"` makes the valid code answer {ok:false}, so a test that expects a discount must fail. */
export function greenleaf(opts: { broken?: "coupon" } = {}): Handler {
  const sessions = new Map<string, string>();
  const orders: { id: string; email: string; lines: { name: string; qty: number }[]; total: number; payment: string }[] = [];
  let nextOrder = 1001;

  return (req, res, url, body) => {
    const path = url.pathname;
    if (serveStatic(DIR, res, url)) return;
    const email = sessions.get(cookie(req, "gl_session") ?? "");
    const guard = (): boolean => {
      if (email) return false;
      redirect(res, `/login?next=${encodeURIComponent(path + url.search)}`);
      return true;
    };

    if (path === "/" ) {
      return html(res, layout("Home", `<h1>Fresh groceries, delivered</h1><p>Shop by category.</p>${productList(Object.values(PRODUCTS).filter((p) => p.category !== "citrus").slice(0, 3))}`));
    }
    if (path === "/login") {
      const next = safeNext(req.method === "POST" ? new URLSearchParams(body).get("next") : url.searchParams.get("next"), "/");
      let error = "";
      if (req.method === "POST") {
        const f = new URLSearchParams(body);
        if (f.get("email") === GREENLEAF_LOGIN.user && f.get("password") === GREENLEAF_LOGIN.password) {
          const token = randomUUID();
          sessions.set(token, GREENLEAF_LOGIN.user);
          return redirect(res, next, { "set-cookie": `gl_session=${token}; Path=/; HttpOnly; SameSite=Lax` });
        }
        error = `<p role="alert">Wrong email or password</p>`;
      }
      return html(res, layout("Sign in", `<h1>Sign in</h1>${error}<form method="post" action="/login"><input type="hidden" name="next" value="${esc(next)}"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="username"><label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="current-password"><button type="submit">Sign in</button></form>`), error ? 401 : 200);
    }
    if (path === "/logout" && req.method === "POST") {
      sessions.delete(cookie(req, "gl_session") ?? "");
      return redirect(res, "/", { "set-cookie": "gl_session=; Path=/; Max-Age=0" });
    }
    if (path === "/search") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const hits = Object.values(PRODUCTS).filter((p) => p.name.toLowerCase().includes(q));
      return html(res, layout("Search", `<h1>Search results</h1><p>${hits.length} result(s) for "${esc(q)}"</p>${productList(hits)}`));
    }
    if (path === "/c/fruits") {
      return html(res, layout("Fruits", `${crumbs(["Home", "/"], ["Fruits"])}<h1>Fruits</h1><p>Sub-categories</p><ul><li><a href="/c/fruits/citrus">Citrus</a></li></ul><h2>Everyday fruit</h2>${productList([PRODUCTS["apple-1kg"]])}`));
    }
    if (path === "/c/fruits/citrus") {
      return html(res, layout("Citrus", `${crumbs(["Home", "/"], ["Fruits", "/c/fruits"], ["Citrus"])}<h1>Citrus</h1>${productList(Object.values(PRODUCTS).filter((p) => p.category === "citrus"))}`));
    }
    if (path === "/c/dairy") {
      const page = Number(url.searchParams.get("page") ?? "1");
      if (!Number.isInteger(page) || page < 1 || page > DAIRY_PAGES) return html(res, layout("Not found", "<h1>No such page</h1>"), 404);
      const nav = `<nav aria-label="Pagination"><p>Page ${page} of ${DAIRY_PAGES}</p>${page > 1 ? `<a href="/c/dairy?page=${page - 1}">Previous page</a> ` : ""}${page < DAIRY_PAGES ? `<a href="/c/dairy?page=${page + 1}">Next page</a>` : ""}</nav>`;
      return html(res, layout("Dairy", `${crumbs(["Home", "/"], ["Dairy"])}<h1>Dairy</h1>${productList(Object.values(PRODUCTS).filter((p) => p.category === "dairy"))}${nav}`));
    }
    const prod = /^\/p\/([\w-]+)$/.exec(path);
    if (prod) {
      const p = PRODUCTS[prod[1]];
      if (!p) return html(res, layout("Not found", "<h1>No such product</h1>"), 404);
      return html(res, layout(p.name, `${crumbs(["Home", "/"], [p.category, `/c/${p.category === "citrus" ? "fruits/citrus" : p.category}`], [p.name])}<h1>${esc(p.name)}</h1><p>${money(p.price)}</p>
<label for="qty">Quantity</label><div><button type="button" id="qty-minus" aria-label="Decrease quantity">-</button> <input id="qty" type="number" value="1" min="1" style="width:4rem;display:inline-block"> <button type="button" id="qty-plus" aria-label="Increase quantity">+</button></div>
<button type="button" class="btn" id="add-to-cart" data-slug="${p.slug}">Add to cart</button><p role="status" id="added" class="ok"></p>
<div role="tablist" aria-label="Product information">
<button role="tab" id="tab-desc" aria-selected="true" aria-controls="panel-desc" type="button">Description</button>
<button role="tab" id="tab-reviews" aria-selected="false" aria-controls="panel-reviews" type="button">Reviews</button>
<button role="tab" id="tab-delivery" aria-selected="false" aria-controls="panel-delivery" type="button">Delivery</button></div>
<div role="tabpanel" id="panel-desc" aria-labelledby="tab-desc"><p>Fresh ${esc(p.name)}, picked this week.</p></div>
<div role="tabpanel" id="panel-reviews" aria-labelledby="tab-reviews" hidden><p>4.6 out of 5 from 38 shoppers.</p></div>
<div role="tabpanel" id="panel-delivery" aria-labelledby="tab-delivery" hidden><p>Free delivery over $20.</p><button type="button" class="btn ghost" id="check-pin">Check PIN</button></div>
<div role="dialog" aria-modal="true" aria-labelledby="pin-title" id="pin-dialog" hidden><h2 id="pin-title">Check delivery PIN</h2>
<form id="pin-form"><label for="pin">PIN code</label><input id="pin" type="text" inputmode="numeric" maxlength="6"><button type="submit">Check</button> <button type="button" class="btn ghost" id="pin-close">Close</button></form><p id="pin-result" role="status"></p></div>`));
    }
    if (path === "/api/pin") return json(res, { ok: url.searchParams.get("pin") === GREENLEAF_KNOWN_PIN });
    if (path === "/api/coupon") {
      return json(res, url.searchParams.get("code") === GREENLEAF_COUPON && opts.broken !== "coupon" ? { ok: true, percent: 10 } : { ok: false });
    }
    if (path === "/account/orders") {
      if (guard()) return;
      const mine = orders.filter((o) => o.email === email);
      const rows = mine.map((o) => `<tr><td><a href="/account/orders/${o.id}">Order #${o.id}</a></td><td>${money(o.total)}</td><td>${esc(o.payment)}</td></tr>`).join("");
      return html(res, layout("Orders", `<h1>Your orders</h1>${mine.length ? `<table><thead><tr><th>Order</th><th>Total</th><th>Payment</th></tr></thead><tbody>${rows}</tbody></table>` : "<p>No orders yet.</p>"}`));
    }
    const detail = /^\/account\/orders\/([\w-]+)$/.exec(path);
    if (detail) {
      if (guard()) return;
      const o = orders.find((x) => x.id === detail[1] && x.email === email);
      if (!o) return html(res, layout("Not found", "<h1>No such order</h1>"), 404);
      return html(res, layout(`Order #${o.id}`, `<h1>Order #${o.id}</h1><ul>${o.lines.map((l) => `<li>${l.qty} x ${esc(l.name)}</li>`).join("")}</ul><p>Total ${money(o.total)}</p>`));
    }
    if (path === "/account/addresses") {
      if (guard()) return;
      return html(res, layout("Addresses", `<h1>Saved addresses</h1><p>No saved addresses.</p>`));
    }
    if (path === "/checkout") {
      if (guard()) return;
      const field = (id: string, label: string, type = "text"): string =>
        `<label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" aria-describedby="${id}-error"><p class="error" id="${id}-error"></p>`;
      const steps = ["Cart", "Delivery", "Payment", "Confirmation"];
      return html(res, layout("Checkout", `<h1>Checkout</h1>
<ol class="steps" aria-label="Checkout steps">${steps.map((s, i) => `<li id="crumb-${s.toLowerCase()}"${i ? "" : ' aria-current="step"'}>${s}</li>`).join("")}</ol>
<section id="step-cart" aria-labelledby="h-cart"><h2 id="h-cart" tabindex="-1">Cart</h2>
<p id="cart-empty">Your cart is empty.</p><table><thead><tr><th>Item</th><th>Qty</th><th>Price</th></tr></thead><tbody id="cart-rows"></tbody></table>
<label for="coupon">Coupon code</label><input id="coupon" type="text"> <button type="button" class="btn ghost" id="apply-coupon">Apply coupon</button><p id="coupon-msg"></p>
<p>Total: <strong id="cart-total">$0.00</strong></p><p class="error" id="cart-error"></p><button type="button" class="btn" id="cart-next">Continue</button></section>
<section id="step-delivery" aria-labelledby="h-delivery" hidden><h2 id="h-delivery" tabindex="-1">Delivery</h2>
${field("fullname", "Full name")}${field("street", "Street address")}${field("city", "City")}${field("postcode", "PIN code")}
<label class="inline"><input type="checkbox" id="other-person"> Deliver to a different person?</label>
<div id="recipient-fields" hidden>${field("recipient", "Recipient name")}${field("recipient-phone", "Recipient phone", "tel")}</div>
<h3>Delivery slot</h3><div class="cal" role="group" aria-label="Delivery slot"><div class="cal-head"><button type="button" id="cal-prev" aria-label="Previous month">&lt;</button><strong id="cal-title" aria-live="polite"></strong><button type="button" id="cal-next" aria-label="Next month">&gt;</button></div><div class="cal-grid" id="cal-grid"></div></div><p id="slot-chosen" role="status"></p>
<button type="button" class="btn ghost" id="delivery-back">Back</button> <button type="button" class="btn" id="delivery-next">Continue</button></section>
<section id="step-payment" aria-labelledby="h-payment" hidden><h2 id="h-payment" tabindex="-1">Payment</h2>
<fieldset><legend>Payment method</legend><label class="inline"><input type="radio" name="payment" id="pay-cod" value="cod"> Cash on delivery</label><br><label class="inline"><input type="radio" name="payment" id="pay-card" value="card"> Test card</label></fieldset>
<div id="card-fields" hidden>${field("card-number", "Card number")}</div><p class="error" id="payment-error" role="alert"></p>
<button type="button" class="btn ghost" id="payment-back">Back</button> <button type="button" class="btn" id="place-order">Place order</button></section>
<section id="step-confirmation" aria-labelledby="h-confirmation" hidden><h2 id="h-confirmation" tabindex="-1">Confirmation</h2><p id="confirmed" role="status"></p><p>Thanks for shopping at Greenleaf Grocer.</p></section>
<script type="application/json" id="products-data">${JSON.stringify(PRODUCTS).replace(/</g, "\\u003c")}</script>`, `<script src="/static/checkout.js"></script>`));
    }
    if (path === "/api/orders" && req.method === "POST") {
      if (!email) return json(res, { error: "Sign in first" }, 401);
      const d = JSON.parse(body) as { cart: Record<string, number>; coupon: string; payment: string; card: string };
      const lines = Object.entries(d.cart).filter(([s]) => PRODUCTS[s]).map(([s, qty]) => ({ name: PRODUCTS[s].name, qty, price: PRODUCTS[s].price }));
      if (!lines.length) return json(res, { error: "Your cart is empty" }, 400);
      if (d.payment !== "cod" && d.payment !== "card") return json(res, { error: "Choose a payment method" }, 400);
      if (d.payment === "card" && d.card !== GREENLEAF_SANDBOX_CARD) return json(res, { error: "Card declined. Use the sandbox test card." }, 402);
      const sub = lines.reduce((t, l) => t + l.price * l.qty, 0);
      const total = +(d.coupon === GREENLEAF_COUPON ? sub * 0.9 : sub).toFixed(2);
      const id = `GL-${nextOrder++}`;
      orders.push({ id, email, lines, total, payment: d.payment === "cod" ? "Cash on delivery" : "Test card" });
      return json(res, { id, total });
    }
    send(res, 404, "text/html", layout("Not found", "<h1>Page not found</h1>"));
  };
}
