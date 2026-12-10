import test from "node:test";
import assert from "node:assert/strict";
import { demoEmail, handleDemoRequest, parseDemoRequest } from "../api/_lib/demoRequest.js";

const good = { name: " Ravi  Kumar ", business: "Sri Lakshmi Finance", phone: "+91 98765 43210", email: "Ravi@Example.com", message: "Daily finance\ncollections" };

function fakeRes() {
  return { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test("demo request: trims, lowercases email, keeps message line breaks", () => {
  const parsed = parseDemoRequest(good);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.name, "Ravi Kumar");
  assert.equal(parsed.value.email, "ravi@example.com");
  assert.equal(parsed.value.message, "Daily finance\ncollections");
});

test("demo request: required fields, phone and email checks", () => {
  assert.equal(parseDemoRequest({ ...good, business: "  " }).ok, false);
  assert.equal(parseDemoRequest({ ...good, phone: "12345" }).ok, false);
  assert.equal(parseDemoRequest({ ...good, phone: "98765abc43210" }).ok, false);
  assert.equal(parseDemoRequest({ ...good, email: "not-an-email" }).ok, false);
  assert.equal(parseDemoRequest({ ...good, email: "" }).ok, true);
});

test("demo request: filled honeypot is accepted silently and not sent", async () => {
  let calls = 0;
  const res = fakeRes();
  await handleDemoRequest({ method: "POST", body: { ...good, website: "spam.example" }, headers: {} }, res, {
    saveRequest: async () => { calls++; return { ok: true }; },
    sendEmail: async () => { calls++; return { ok: true }; },
  });
  assert.equal(res.code, 200);
  assert.equal(calls, 0);
});

test("demo request: email goes to support with reply-to and escaped html", () => {
  const mail = demoEmail({ ...parseDemoRequest(good).value, business: "<b>Shop</b>" }, {});
  assert.deepEqual(mail.to, ["support@myfintracker.com"]);
  assert.equal(mail.reply_to, "ravi@example.com");
  assert.match(mail.subject, /Demo request/);
  assert.ok(mail.html.includes("&lt;b&gt;Shop&lt;/b&gt;"));
  assert.equal(demoEmail({ ...parseDemoRequest(good).value, email: "" }).reply_to, undefined);
});

test("demo request: ok if either email or save works; 502 only when both fail", async () => {
  const run = async (emailOk, saveOk) => {
    const res = fakeRes();
    let savedMeta;
    await handleDemoRequest({ method: "POST", body: good, headers: { host: "myfintracker.com" } }, res, {
      sendEmail: async () => ({ ok: emailOk, error: "x" }),
      saveRequest: async (_r, meta) => { savedMeta = meta; return { ok: saveOk, error: "y" }; },
    });
    return { code: res.code, savedMeta };
  };
  const errors = console.error; console.error = () => {};
  try {
    const both = await run(true, true);
    assert.equal(both.code, 200);
    assert.deepEqual(both.savedMeta, { source_host: "myfintracker.com", emailed: true });
    assert.equal((await run(false, true)).code, 200);
    assert.equal((await run(true, false)).code, 200);
    assert.equal((await run(false, false)).code, 502);
  } finally { console.error = errors; }
});

test("demo request: only POST", async () => {
  const res = fakeRes();
  await handleDemoRequest({ method: "GET" }, res);
  assert.equal(res.code, 405);
});
