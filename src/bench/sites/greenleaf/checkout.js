/* Greenleaf checkout: Cart -> Delivery -> Payment -> Confirmation, all at one URL (no hash, no pushState). */
(function () {
  var P = JSON.parse(document.getElementById("products-data").textContent);
  var order = ["cart", "delivery", "payment", "confirmation"];
  var coupon = "";
  var discount = 0;
  var $ = function (id) { return document.getElementById(id); };
  var money = function (n) { return "$" + n.toFixed(2); };

  function show(step) {
    order.forEach(function (s) {
      $("step-" + s).hidden = s !== step;
      var li = $("crumb-" + s);
      if (s === step) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
    $("step-" + step).querySelector("h2").focus();
  }
  function subtotal() { var c = getCart(), t = 0; for (var k in c) if (P[k]) t += P[k].price * c[k]; return t; }
  function total() { return +(subtotal() * (1 - discount)).toFixed(2); }
  function paint() {
    var c = getCart(), rows = "";
    for (var k in c) if (P[k]) rows += "<tr><td>" + P[k].name + "</td><td>" + c[k] + "</td><td>" + money(P[k].price * c[k]) + "</td></tr>";
    $("cart-rows").innerHTML = rows;
    $("cart-empty").hidden = rows !== "";
    $("cart-total").textContent = money(total());
  }
  paint();

  $("apply-coupon").onclick = function () {
    var code = $("coupon").value.trim(), out = $("coupon-msg");
    fetch("/api/coupon?code=" + encodeURIComponent(code)).then(function (r) { return r.json(); }).then(function (d) {
      coupon = d.ok ? code : "";
      discount = d.ok ? d.percent / 100 : 0;
      out.setAttribute("role", d.ok ? "status" : "alert");
      out.textContent = d.ok ? "Coupon applied: " + d.percent + "% off" : "Invalid code";
      paint();
    });
  };
  $("cart-next").onclick = function () {
    if (rowsEmpty()) { $("cart-error").textContent = "Your cart is empty. Add a product first."; return; }
    $("cart-error").textContent = "";
    show("delivery");
  };
  function rowsEmpty() { return subtotal() === 0; }

  /* Delivery */
  var other = $("other-person"), extra = $("recipient-fields");
  other.onchange = function () { extra.hidden = !other.checked; };
  function need(id, msg) {
    var el = $(id), err = $(id + "-error");
    var bad = el.value.trim() === "";
    err.textContent = bad ? msg : "";
    el.setAttribute("aria-invalid", String(bad));
    return !bad;
  }
  $("delivery-next").onclick = function () {
    var ok = [need("fullname", "Enter your full name"), need("street", "Enter your street address"), need("city", "Enter your city"), need("postcode", "Enter your PIN code")];
    if (other.checked) ok.push(need("recipient", "Enter the recipient's name"), need("recipient-phone", "Enter the recipient's phone number"));
    if (ok.indexOf(false) === -1) show("payment");
  };
  $("delivery-back").onclick = function () { show("cart"); };

  /* Delivery slot date picker: next-month arrows never end. */
  var view = new Date(); view.setDate(1);
  function drawCal() {
    $("cal-title").textContent = view.toLocaleString("en", { month: "long", year: "numeric" });
    var n = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate(), h = "";
    for (var d = 1; d <= n; d++) h += '<button type="button" aria-pressed="false" data-day="' + d + '">' + d + "</button>";
    $("cal-grid").innerHTML = h;
  }
  $("cal-prev").onclick = function () { view.setMonth(view.getMonth() - 1); drawCal(); };
  $("cal-next").onclick = function () { view.setMonth(view.getMonth() + 1); drawCal(); };
  $("cal-grid").onclick = function (e) {
    var b = e.target.closest("button"); if (!b) return;
    $("cal-grid").querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
    b.setAttribute("aria-pressed", "true");
    $("slot-chosen").textContent = "Delivery slot: " + $("cal-title").textContent + " " + b.getAttribute("data-day");
  };
  drawCal();

  /* Payment */
  var radios = document.querySelectorAll("input[name=payment]");
  radios.forEach(function (r) { r.onchange = function () { $("card-fields").hidden = !$("pay-card").checked; }; });
  $("payment-back").onclick = function () { show("delivery"); };
  $("place-order").onclick = function () {
    var err = $("payment-error"); err.textContent = "";
    var method = $("pay-card").checked ? "card" : $("pay-cod").checked ? "cod" : "";
    if (!method) { err.textContent = "Choose a payment method"; return; }
    if (method === "card" && !need("card-number", "Enter the card number")) return;
    fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cart: getCart(), coupon: coupon, payment: method, card: $("card-number").value }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok) { err.textContent = x.d.error; return; }
        saveCart({});
        $("confirmed").textContent = "Order #" + x.d.id + " confirmed";
        show("confirmation");
      });
  };
})();
