import { expect, test } from "bun:test";
import { clusterAnswer, shownOptionValue, type ClusterList } from "./cluster-address.ts";

/** The list of an engine on this computer that runs with the list as it is saved. */
const local = (...hosts: string[]): ClusterList => ({ heldBy: "this_computer", saved: hosts, applied: hosts });

// From the table of the engine itself: tests/test_config_cluster.py at v0.5.0, with entries Preferences can save.
test.each([
  ["http://node.example.com", [], "unlisted"],
  ["http://other.example.com", ["node.example.com"], "unlisted"],
  ["http://node.example.com:3000", ["node.example.com"], "unlisted"],
  ["http://node.example.com:3001", ["node.example.com:3000"], "unlisted"],
  ["http://node.example.com", ["node.example.com"], "allowed"],
  ["http://node.example.com:80", ["node.example.com"], "allowed"],
  ["http://node.example.com", ["node.example.com:80"], "allowed"],
  ["https://node.example.com", ["node.example.com"], "allowed"],
  ["https://node.example.com:443", ["node.example.com"], "allowed"],
  ["https://node.example.com", ["http://node.example.com"], "unlisted"],
  ["http://node.example.com", ["https://node.example.com"], "unlisted"],
  ["https://node.example.com", ["node.example.com:443"], "allowed"],
  ["https://node.example.com:443/?token=fake-for-tests-abc123", ["https://node.example.com:443"], "allowed"],
  ["HTTP://NODE.Example.com:3000/", ["node.example.com:3000"], "allowed"],
  ["http://node.example.com:3000/?token=fake-for-tests-abc123", ["node.example.com:3000"], "allowed"],
  ["http://node.example.com:3000", ["http://node.example.com:3000"], "allowed"],
  ["http://b.example.com:3000", ["a.example.com", "b.example.com:3000"], "allowed"],
  ["http://10.0.0.5:3000", ["10.0.0.5:3000"], "allowed"],
  ["https://node.example.com:8443", ["node.example.com:8443"], "scheme_port"],
  ["http://node.example.com:443", ["node.example.com:443"], "scheme_port"],
  ["ftp://node.example.com", ["node.example.com"], "address"],
  ["node.example.com:3000", ["node.example.com:3000"], "address"],
  ["http://node.example.com:99999", ["node.example.com"], "address"],
  ["http://node:3000]/", ["node:3000"], "address"],
  // The option itself takes no username and no IPv6 address, whatever the list holds.
  ["http://user:fake-for-tests-abc123@node.example.com:3000", ["node.example.com:3000"], "address"],
  ["http://[::1]:3000", ["[::1]:3000"], "address"],
] as const)("%p with the list %p is %p", (address, hosts, answer) => {
  expect(clusterAnswer(address, local(...hosts))).toBe(answer);
});

test("a saved change that waits for the next engine start is told apart from an address that is in no list", () => {
  const address = "http://node.example.com:3000", entry = "node.example.com:3000";
  const answer = (saved: string[], applied: string[] | null) => clusterAnswer(address, { heldBy: "this_computer", saved, applied });
  expect(answer([entry], [])).toBe("waits");
  expect(answer([], [entry])).toBe("removed");
  expect(answer([], [])).toBe("unlisted");
  // The same machine under another spelling is no change.
  expect(answer([`http://${entry}`], [entry])).toBe("allowed");
  for (const saved of [[], [entry]]) expect(answer(saved, null)).toBe("unknown");
});

test("a remote engine's list is never guessed, and only what every engine refuses is said", () => {
  const remote: ClusterList = { heldBy: "remote_operator" };
  expect(clusterAnswer("http://node.example.com:3000", remote)).toBe("remote");
  expect(clusterAnswer("https://node.example.com:3000", remote)).toBe("scheme_port");
  expect(clusterAnswer("node.example.com:3000", remote)).toBe("address");
});

test("a shown cluster address holds no token and no password, and every other value stays as it is", () => {
  expect(shownOptionValue("sm-cluster", "http://node.example.com:3000")).toBe("http://node.example.com:3000");
  expect(shownOptionValue("sm-cluster", "http://node.example.com/")).toBe("http://node.example.com/");
  expect(shownOptionValue("sm-cluster", "http://node.example.com:3000/?token=fake-for-tests-abc123")).toBe("http://node.example.com:3000/...");
  expect(shownOptionValue("sm-cluster", "http://node.example.com?token=fake-for-tests-abc123")).toBe("http://node.example.com/...");
  for (const secret of ["http://user:fake-for-tests-abc123@node.example.com", "http://user:fake-for-tests/abc123@node.example.com", "node.example.com?token=fake-for-tests-abc123"]) {
    expect(shownOptionValue("sm-cluster", secret)).toBe("...");
  }
  for (const value of ["None", "", undefined]) expect(shownOptionValue("sm-cluster", value)).toBe(value);
  expect(shownOptionValue("boundary", "http://node.example.com/?a=b")).toBe("http://node.example.com/?a=b");
  expect(shownOptionValue("dtm", true)).toBe(true);
});
