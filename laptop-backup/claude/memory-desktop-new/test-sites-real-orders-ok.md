---
name: test-sites-real-orders-ok
description: "sabjimitra.com and similar under-development sites are the user's own test sites; full E2E incl. placing orders is wanted (2026-12-02)"
metadata:
  node_type: memory
  type: project
  originSessionId: c9ec275b-fd12-495b-a457-186b0748c9d3
  modified: 2026-12-02T12:15:56.121Z
---

On 2026-12-02 the user said sabjimitra.com (and the sites they test) are under development and take no real money, and asked for full end-to-end tests including placing orders.

**Why:** the purchase guard (agent never places orders on non-sandbox hosts) was built after a run clicked "Confirm order · ₹336" there; the user clarified it's their dev site.
**How to apply:** the guard's default stays "stop and ask"; a per-project admin switch "Test site: orders and payments here are not real" allows orders on that project's own host. Card payment fields and other-domain gateways still ask. Still never send real SMS OTPs without a person. Related: [[keep-sprints-going]], [[recorder-agent-decisions]]
