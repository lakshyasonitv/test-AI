import { apiAnswers, editPages, editResponse, editScript, pageFails, type Mutant } from "../mutate.js";

/**
 * Greenleaf breakages, written from what the shop DOES (cart, coupon, PIN check, delivery form, orders, navigation), not from
 * the cases the explorer happens to suggest: a list aimed at the cases would flatter the score.
 */
const DIR = new URL("./", import.meta.url);
const app = (from: string, to: string) => (h: Parameters<Mutant["wrap"]>[0]) => editScript(h, DIR, "app.js", from, to);
const checkout = (from: string, to: string) => (h: Parameters<Mutant["wrap"]>[0]) => editScript(h, DIR, "checkout.js", from, to);

export const GREENLEAF_MUTANTS: Mutant[] = [
  { id: "gl-orders-page-500", label: "Your orders page returns 500", feature: "order history page",
    wrap: (h) => pageFails(h, "/account/orders") },
  { id: "gl-order-api-500", label: "Placing an order: the order API returns 500", feature: "placing an order",
    wrap: (h) => apiAnswers(h, "/api/orders", { error: "Server error" }, 500) },
  { id: "gl-confirm-despite-failure", label: "Order API fails but the page still shows a confirmation", feature: "order confirmation",
    probe: "/static/checkout.js",
    wrap: (h) => checkout('if (!x.ok) { err.textContent = x.d.error; return; }', "")(apiAnswers(h, "/api/orders", { error: "Server error" }, 500)) },
  { id: "gl-coupon-always-ok", label: "Coupon check accepts any code", feature: "coupon validation",
    probe: "/api/coupon?code=not-a-code",
    wrap: (h) => apiAnswers(h, "/api/coupon", { ok: true, percent: 10 }) },
  { id: "gl-pin-always-ok", label: "Delivery PIN check says every PIN is deliverable", feature: "delivery PIN check",
    probe: "/api/pin?pin=000000",
    wrap: (h) => apiAnswers(h, "/api/pin", { ok: true }) },
  { id: "gl-delivery-errors-removed", label: "Delivery form shows no field error messages", feature: "delivery form validation messages",
    probe: "/static/checkout.js",
    wrap: checkout('err.textContent = bad ? msg : "";', 'err.textContent = "";') },
  { id: "gl-postcode-not-required", label: "PIN code on the delivery form is no longer required", feature: "delivery form required fields",
    probe: "/static/checkout.js",
    wrap: checkout('need("postcode", "Enter your PIN code")', "true") },
  { id: "gl-add-to-cart-noop", label: "Add to cart says it worked but adds nothing", feature: "add to cart",
    probe: "/static/app.js",
    wrap: app("saveCart(c);", "") },
  { id: "gl-total-wrong", label: "Cart total is one dollar too high", feature: "cart total",
    probe: "/static/checkout.js",
    wrap: checkout('money(total())', "money(total() + 1)") },
  { id: "gl-cart-name-wrong", label: "Cart rows show the product code instead of its name", feature: "cart contents",
    probe: "/static/checkout.js",
    wrap: checkout('P[k].name + "</td><td>"', 'P[k].slug + "</td><td>"') },
  { id: "gl-nav-dairy-wrong-link", label: "The Dairy menu link goes to Fruits", feature: "category navigation",
    probe: "/",
    wrap: (h) => editPages(h, '<a href="/c/dairy">Dairy</a>', '<a href="/c/fruits">Dairy</a>') },
  { id: "gl-dairy-heading-wrong", label: "The Dairy page is headed Milk", feature: "category page heading",
    probe: "/c/dairy",
    wrap: (h) => editResponse(h, (p) => p === "/c/dairy", (t) => t.replace("<h1>Dairy</h1>", "<h1>Milk</h1>")) },
];
