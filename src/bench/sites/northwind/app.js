/* Northwind: profile menu and the Renew dialog. */
(function () {
  var btn = document.getElementById("profile-btn"), list = document.getElementById("profile-menu");
  function toggle(open) { btn.setAttribute("aria-expanded", String(open)); list.hidden = !open; }
  btn.addEventListener("click", function () { toggle(btn.getAttribute("aria-expanded") !== "true"); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") toggle(false); });
  list.addEventListener("click", function (e) {
    var go = e.target.closest("[data-go]");
    if (go) location.assign(go.getAttribute("data-go"));
  });

  var dlg = document.getElementById("renew-dialog");
  if (!dlg) return;
  var current = null;
  document.querySelectorAll("[data-renew]").forEach(function (b) {
    b.onclick = function () { current = b; document.getElementById("renew-title-text").textContent = b.getAttribute("data-title"); dlg.hidden = false; document.getElementById("renew-weeks").focus(); };
  });
  document.getElementById("renew-cancel").onclick = function () { dlg.hidden = true; if (current) current.focus(); };
  document.getElementById("renew-form").onsubmit = function (e) {
    e.preventDefault();
    var weeks = document.getElementById("renew-weeks").value;
    fetch("/api/renew", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: current.getAttribute("data-renew"), weeks: weeks }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        dlg.hidden = true;
        document.getElementById("loan-due-" + current.getAttribute("data-renew")).textContent = d.due;
        document.getElementById("renew-status").textContent = "Renewed: " + current.getAttribute("data-title") + " is now due " + d.due;
      });
  };
})();
