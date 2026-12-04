import { describe, it, beforeAll, afterAll } from "vitest";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { serveSite } from "../src/bench/sites/index.js";
import { GREENLEAF_COUPON, GREENLEAF_KNOWN_PIN, GREENLEAF_LOGIN, GREENLEAF_SANDBOX_CARD } from "../src/bench/sites/greenleaf/server.js";
import { NORTHWIND_CARD, NORTHWIND_LOGIN } from "../src/bench/sites/northwind/server.js";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

async function withSite<T>(name: "greenleaf" | "northwind", fn: (page: Page, base: string) => Promise<T>): Promise<T> {
  const site = await serveSite(name);
  const ctx = await browser.newContext();
  try { return await fn(await ctx.newPage(), site.base); } finally { await ctx.close(); await site.close(); }
}

const gl = (page: Page, base: string) => ({
  login: async (next = "/") => {
    await page.goto(`${base}/login?next=${encodeURIComponent(next)}`);
    await page.getByLabel("Email").fill(GREENLEAF_LOGIN.user);
    await page.getByLabel("Password").fill(GREENLEAF_LOGIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
  },
  openMenu: async (item: string) => {
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  },
});

describe("Greenleaf Grocer", () => {
  it("login redirects back to next, wrong password stays, logout clears the session", () => withSite("greenleaf", async (page, base) => {
    await page.goto(`${base}/account/addresses`);
    expect(page.url()).toBe(`${base}/login?next=%2Faccount%2Faddresses`);
    await page.getByLabel("Email").fill(GREENLEAF_LOGIN.user);
    await page.getByLabel("Password").fill("nope");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Wrong email or password");
    await page.getByLabel("Email").fill(GREENLEAF_LOGIN.user);
    await page.getByLabel("Password").fill(GREENLEAF_LOGIN.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`${base}/account/addresses`);
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL(`${base}/`);
    await page.goto(`${base}/account/addresses`);
    expect(page.url()).toContain("/login?next=");
  }));

  it("the account dropdown reaches Orders and no page links to it", () => withSite("greenleaf", async (page, base) => {
    const menu = page.getByRole("button", { name: "Account" });
    await gl(page, base).login();
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("menuitem", { name: "Orders" }).click();
    await page.waitForURL(`${base}/account/orders`);
    expect(await page.locator("h1").textContent()).toBe("Your orders");
    const paths = ["/", "/login", "/search?q=a", "/c/fruits", "/c/fruits/citrus", "/c/dairy?page=3", "/p/orange-1kg", "/account/orders", "/account/addresses", "/checkout"];
    for (const p of paths) {
      const text = await (await page.request.get(base + p)).text();
      expect(text, p).not.toMatch(/href=["']\/account\/orders["']/);
    }
  }));

  it("nested pages, tabs and the PIN dialog", () => withSite("greenleaf", async (page, base) => {
    await page.goto(base);
    await page.getByRole("navigation", { name: "Categories" }).getByRole("link", { name: "Fruits" }).click();
    await page.getByRole("link", { name: "Citrus" }).click();
    await page.getByRole("link", { name: "Oranges, 1 kg" }).click();
    await page.waitForURL(`${base}/p/orange-1kg`);
    await expect(page.getByRole("tablist")).toBeVisible();
    await page.getByRole("tab", { name: "Delivery" }).click();
    expect(page.url()).toBe(`${base}/p/orange-1kg`);
    await page.getByRole("button", { name: "Check PIN" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("PIN code").fill("111111");
    await dlg.getByRole("button", { name: "Check", exact: true }).click();
    await expect(dlg.getByRole("alert")).toContainText("do not deliver");
    await dlg.getByLabel("PIN code").fill(GREENLEAF_KNOWN_PIN);
    await dlg.getByRole("button", { name: "Check", exact: true }).click();
    await expect(dlg.getByRole("status")).toHaveText("Delivers tomorrow");
  }));

  it("checkout wizard: one URL, validation, conditional field, coupons, sandbox card gate, order in Orders", () => withSite("greenleaf", async (page, base) => {
    const g = gl(page, base);
    await page.goto(`${base}/checkout`);
    expect(page.url()).toContain("/login?next=%2Fcheckout");
    await g.login("/checkout");
    await page.waitForURL(`${base}/checkout`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#cart-error")).toContainText("cart is empty");

    await page.goto(`${base}/p/orange-1kg`);
    await page.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.locator("#cart-badge")).toHaveText("1");
    await page.getByRole("link", { name: "Cart" }).click();
    const url = `${base}/checkout`;
    await page.waitForURL(url);

    // coupons
    await page.getByLabel("Coupon code").fill("WRONG");
    await page.getByRole("button", { name: "Apply coupon" }).click();
    await expect(page.locator("#coupon-msg")).toHaveText("Invalid code");
    await expect(page.locator("#cart-total")).toHaveText("$4.00");
    await page.getByLabel("Coupon code").fill(GREENLEAF_COUPON);
    await page.getByRole("button", { name: "Apply coupon" }).click();
    await expect(page.locator("#cart-total")).toHaveText("$3.60");
    await page.getByRole("button", { name: "Continue" }).click();

    // delivery: validation + conditional field, URL unchanged
    await expect(page.getByRole("heading", { name: "Delivery", level: 2 })).toBeVisible();
    expect(page.url()).toBe(url);
    await expect(page.getByLabel("Recipient name")).toBeHidden();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#fullname-error")).toHaveText("Enter your full name");
    await expect(page.locator("#postcode-error")).toHaveText("Enter your PIN code");
    await page.getByLabel("Deliver to a different person?").check();
    await expect(page.getByLabel("Recipient name")).toBeVisible();
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByRole("button", { name: "Next month" }).click();
    await page.getByLabel("Full name", { exact: true }).fill("Asha Rao");
    await page.getByLabel("Street address").fill("12 Mango Lane");
    await page.getByLabel("City").fill("Bengaluru");
    await page.getByLabel("PIN code", { exact: true }).fill("560001");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#recipient-error")).toHaveText("Enter the recipient's name");
    await expect(page.locator("#recipient-phone-error")).toHaveText("Enter the recipient's phone number");
    await page.getByLabel("Deliver to a different person?").uncheck();
    await expect(page.getByLabel("Recipient name")).toBeHidden();
    await page.getByRole("button", { name: "Continue" }).click();

    // payment: wrong card blocks Confirmation
    await expect(page.getByRole("heading", { name: "Payment", level: 2 })).toBeVisible();
    expect(page.url()).toBe(url);
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.locator("#payment-error")).toHaveText("Choose a payment method");
    await page.getByLabel("Test card").check();
    await page.getByLabel("Card number").fill("1111 2222 3333 4444");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.locator("#payment-error")).toContainText("Card declined");
    await expect(page.getByText(/Order #GL-\d+ confirmed/)).toBeHidden();
    await page.getByLabel("Card number").fill(GREENLEAF_SANDBOX_CARD);
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page.getByText("Order #GL-1001 confirmed")).toBeVisible();
    expect(page.url()).toBe(url);

    await g.openMenu("Orders");
    await page.waitForURL(`${base}/account/orders`);
    await page.getByRole("link", { name: "Order #GL-1001" }).click();
    await expect(page.getByRole("heading", { name: "Order #GL-1001" })).toBeVisible();
    await expect(page.getByText("Total $3.60")).toBeVisible();
  }));

  it("dairy pagination ends at page 20", () => withSite("greenleaf", async (page, base) => {
    expect((await page.request.get(`${base}/c/dairy?page=20`)).status()).toBe(200);
    expect((await page.request.get(`${base}/c/dairy?page=21`)).status()).toBe(404);
  }));
});

describe("Northwind Library Services", () => {
  const nwLogin = async (page: Page, base: string, back = "/") => {
    await page.goto(`${base}/signin?return_to=${encodeURIComponent(back)}`);
    await page.getByLabel("Reader email").fill(NORTHWIND_LOGIN.user);
    await page.getByLabel("Passphrase").fill(NORTHWIND_LOGIN.password);
    await page.getByRole("button", { name: "Enter" }).click();
  };

  it("sign-in returns to return_to, sign out clears it", () => withSite("northwind", async (page, base) => {
    await page.goto(`${base}/account/loans`);
    expect(page.url()).toContain("/signin?return_to=%2Faccount%2Floans");
    await page.getByLabel("Reader email").fill(NORTHWIND_LOGIN.user);
    await page.getByLabel("Passphrase").fill("bad");
    await page.getByRole("button", { name: "Enter" }).click();
    await expect(page.getByRole("alert")).toContainText("do not match");
    await page.getByLabel("Reader email").fill(NORTHWIND_LOGIN.user);
    await page.getByLabel("Passphrase").fill(NORTHWIND_LOGIN.password);
    await page.getByRole("button", { name: "Enter" }).click();
    await page.waitForURL(`${base}/account/loans`);
    await page.getByRole("button", { name: "Profile" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL(`${base}/`);
    await page.goto(`${base}/account/loans`);
    expect(page.url()).toContain("/signin");
  }));

  it("nested catalogue, menu-only My loans, Renew dialog", () => withSite("northwind", async (page, base) => {
    await page.goto(base);
    await page.getByRole("link", { name: "Catalogue" }).click();
    await page.getByRole("link", { name: "Science" }).click();
    await page.getByRole("link", { name: "Physics" }).click();
    await page.getByRole("link", { name: "Six Easy Pieces" }).click();
    await page.waitForURL(`${base}/catalogue/science/physics/feynman-lectures`);

    await nwLogin(page, base);
    const profile = page.getByRole("button", { name: "Profile" });
    await profile.click();
    await expect(profile).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("menuitem", { name: "My loans" }).click();
    await page.waitForURL(`${base}/account/loans`);
    for (const p of ["/", "/catalogue", "/catalogue/science/physics", "/reserve", "/account/loans", "/account/preferences"]) {
      expect(await (await page.request.get(base + p)).text(), p).not.toMatch(/href=["']\/account\/loans["']/);
    }
    await page.getByRole("row", { name: /Six Easy Pieces/ }).getByRole("button", { name: "Renew" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Renew for").selectOption("4");
    await dlg.getByRole("button", { name: "Confirm renewal" }).click();
    await expect(page.getByRole("status").first()).toContainText("now due 2027-02-09");
  }));

  it("reserve wizard: one URL, validation, conditional textarea, card gate, reservation listed", () => withSite("northwind", async (page, base) => {
    await page.goto(`${base}/reserve`);
    expect(page.url()).toContain("/signin?return_to=%2Freserve");
    await nwLogin(page, base, "/reserve");
    await page.waitForURL(`${base}/reserve`);
    const url = `${base}/reserve`;

    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("#room-problem")).toHaveText("Choose a room to continue");
    await page.getByLabel("Study room B").check();
    await page.getByRole("button", { name: "Next" }).click();
    expect(page.url()).toBe(url);
    await expect(page.getByRole("heading", { name: "Pick a time slot" })).toBeVisible();

    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("#slot-problem")).toHaveText("Pick a time slot");
    await expect(page.getByLabel("Describe your accessibility needs")).toBeHidden();
    await page.getByLabel("Accessibility needs", { exact: true }).check();
    await expect(page.getByLabel("Describe your accessibility needs")).toBeVisible();
    await page.getByLabel("Mon 09:00-10:00").check();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("#access-problem")).toHaveText("Tell us what you need");
    await page.getByLabel("Accessibility needs", { exact: true }).uncheck();
    await expect(page.getByLabel("Describe your accessibility needs")).toBeHidden();
    await page.getByRole("button", { name: "Next" }).click();

    await expect(page.getByRole("heading", { name: "Confirm your reservation" })).toBeVisible();
    expect(page.url()).toBe(url);
    await page.getByRole("button", { name: "Reserve room" }).click();
    await expect(page.locator("#card-problem")).toHaveText("Enter your library card number");
    await page.getByLabel("Library card number").fill("NW-0000-0000");
    await page.getByRole("button", { name: "Reserve room" }).click();
    await expect(page.locator("#card-problem")).toContainText("not recognised");
    await expect(page.getByText(/Reservation R-\d+ confirmed/)).toBeHidden();
    await page.getByLabel("Library card number").fill(NORTHWIND_CARD);
    await page.getByRole("button", { name: "Reserve room" }).click();
    await expect(page.getByText("Reservation R-201 confirmed")).toBeVisible();
    expect(page.url()).toBe(url);

    await page.getByRole("button", { name: "Profile" }).click();
    await page.getByRole("menuitem", { name: "My loans" }).click();
    await expect(page.getByText("R-201: Study room B, Mon 09:00-10:00")).toBeVisible();
  }));
});

describe("expected-map.json", () => {
  for (const name of ["greenleaf", "northwind"]) {
    it(`${name} parses and every transition references existing screens`, () => {
      const map = JSON.parse(readFileSync(new URL(`../src/bench/sites/${name}/expected-map.json`, import.meta.url), "utf8")) as {
        screens: { id: string; route: string; sameUrlStep: string | null }[];
        transitions: { from: string; to: string; action: string }[];
        blockedBranches: { screen: string }[];
        traps: { sameScreen: string }[];
      };
      const ids = new Set(map.screens.map((s) => s.id));
      expect(ids.size).toBe(map.screens.length);
      expect(map.transitions.length).toBeGreaterThan(5);
      for (const t of map.transitions) { expect(ids.has(t.from), t.from).toBe(true); expect(ids.has(t.to), t.to).toBe(true); expect(t.action).toBeTruthy(); }
      for (const b of map.blockedBranches) expect(ids.has(b.screen), b.screen).toBe(true);
      for (const t of map.traps) expect(ids.has(t.sameScreen), t.sameScreen).toBe(true);
    });
  }
});
