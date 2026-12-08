/* Reserve a room: Room -> Time slot -> Confirm, all at one URL. */
(function () {
  var order = ["room", "slot", "confirm"];
  var $ = function (id) { return document.getElementById(id); };
  function show(step) {
    order.forEach(function (s) {
      $("pane-" + s).hidden = s !== step;
      var li = $("stage-" + s);
      if (s === step) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
    $("pane-" + step).querySelector("h2").focus();
  }
  function picked(name) { var r = document.querySelector("input[name=" + name + "]:checked"); return r ? r.value : ""; }

  $("room-next").onclick = function () {
    $("room-problem").textContent = picked("room") ? "" : "Choose a room to continue";
    if (picked("room")) show("slot");
  };
  var access = $("needs-access");
  access.onchange = function () { $("access-wrap").hidden = !access.checked; };
  $("slot-back").onclick = function () { show("room"); };
  $("slot-next").onclick = function () {
    var ok = !!picked("slot");
    $("slot-problem").textContent = ok ? "" : "Pick a time slot";
    if (access.checked && $("access-text").value.trim() === "") { $("access-problem").textContent = "Tell us what you need"; ok = false; } else $("access-problem").textContent = "";
    if (ok) {
      $("summary").textContent = picked("room") + ", " + picked("slot");
      show("confirm");
    }
  };
  $("confirm-back").onclick = function () { show("slot"); };
  $("reserve-submit").onclick = function () {
    var card = $("card").value.trim();
    if (!card) { $("card-problem").textContent = "Enter your library card number"; return; }
    $("card-problem").textContent = "";
    fetch("/api/reservations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ room: picked("room"), slot: picked("slot"), card: card, access: access.checked ? $("access-text").value : "" }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (!x.ok) { $("card-problem").textContent = x.d.error; return; }
        $("reserved").textContent = "Reservation " + x.d.id + " confirmed";
        $("pane-confirm").hidden = true;
        $("pane-done").hidden = false;
        order.forEach(function (s) { $("stage-" + s).removeAttribute("aria-current"); });
        $("pane-done").querySelector("h2").focus();
      });
  };
})();
