import test from "node:test";
import assert from "node:assert/strict";
import { membersForCompany } from "../src/features/accounts/model/teamLogins.js";

const members = [
  { userId: "a", fullName: "aarush", companyIds: ["advika"] },
  { userId: "b", fullName: "Sudheer CA", companyIds: ["buyyani"] },
  { userId: "c", fullName: "Ravi", companyIds: ["ayyappa", "buyyani"] },
  { userId: "d", fullName: "New login", companyIds: [] },
];

test("only logins that can open the company in view, plus unassigned ones", () => {
  assert.deepEqual(membersForCompany(members, "ayyappa").map(row => row.userId), ["c", "d"]);
  assert.deepEqual(membersForCompany(members, "buyyani").map(row => row.userId), ["b", "c", "d"]);
});

test("no company open: everyone", () => {
  assert.equal(membersForCompany(members, "").length, 4);
});
