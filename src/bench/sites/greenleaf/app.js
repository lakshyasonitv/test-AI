/* Greenleaf Grocer: header menu, cart badge, product tabs, PIN dialog, qty stepper. */
var CART_KEY = "gl_cart";
function getCart() { try { return JSON.parse(localStorage.getItem(CART_KEY)) || {}; } catch (e) { return {}; } }
function saveCart(c) { localStorage.setItem(CART_KEY, JSON.stringify(c)); paintBadge(); }
function paintBadge() {
  var n = 0, c = getCart();
  for (var k in c) n += c[k];
  var b = document.getElementById("cart-badge");
  if (b) b.textContent = String(n);
}
paintBadge();

(function menu() {
  var btn = document.getElementById("account-btn"), list = document.getElementById("account-menu");
  function toggle(open) { btn.setAttribute("aria-expanded", String(open)); list.hidden = !open; }
  btn.addEventListener("click", function () { toggle(btn.getAttribute("aria-expanded") !== "true"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") toggle(false); });
  list.addEventListener("click", function (e) {
    var go = e.target.closest("[data-go]");
    if (go) location.assign(go.getAttribute("data-go"));
  });
})();

(function tabs() {
  var tabs = document.querySelectorAll("[role=tab]");
  tabs.forEach(function (t) {
    t.addEventListener("click", function () {
      tabs.forEach(function (o) {
        var on = o === t;
        o.setAttribute("aria-selected", String(on));
        document.getElementById(o.getAttribute("aria-controls")).hidden = !on;
      });
    });
  });
})();

(function product() {
  var add = document.getElementById("add-to-cart");
  if (!add) return;
  var qty = document.getElementById("qty");
  document.getElementById("qty-minus").onclick = function () { qty.value = Math.max(1, +qty.value - 1); };
  document.getElementById("qty-plus").onclick = function () { qty.value = +qty.value + 1; };
  add.onclick = function () {
    var c = getCart(), slug = add.getAttribute("data-slug");
    c[slug] = (c[slug] || 0) + Math.max(1, +qty.value);
    saveCart(c);
    document.getElementById("added").textContent = "Added to cart";
  };
  var dlg = document.getElementById("pin-dialog");
  if (!dlg) return;
  var opener = document.getElementById("check-pin");
  opener.onclick = function () { dlg.hidden = false; document.getElementById("pin").focus(); };
  document.getElementById("pin-close").onclick = function () { dlg.hidden = true; opener.focus(); };
  document.getElementById("pin-form").onsubmit = function (e) {
    e.preventDefault();
    var out = document.getElementById("pin-result");
    fetch("/api/pin?pin=" + encodeURIComponent(document.getElementById("pin").value)).then(function (r) { return r.json(); }).then(function (d) {
      out.setAttribute("role", d.ok ? "status" : "alert");
      out.textContent = d.ok ? "Delivers tomorrow" : "Sorry, we do not deliver to that PIN yet";
    });
  };
})();
