import { expect, test } from "bun:test";
import { CLUSTER_HOST_MAX_LENGTH } from "../../shared/api-types.ts";
import { checkClusterHost, withClusterHosts } from "./cluster-hosts.ts";

test.each([
  ["node.example.com:3000", "node.example.com:3000"],
  ["  Node.Example.COM:3000  ", "node.example.com:3000"],
  ["node-1", "node-1"],
  ["localhost:3000", "localhost:3000"],
  ["10.0.0.5:3000", "10.0.0.5:3000"],
  ["node.example.com:443", "node.example.com:443"],
  ["node.example.com:03000", "node.example.com:3000"],
  ["node.example.com/", "node.example.com"],
  ["http://node.example.com", "http://node.example.com"],
  ["http://node.example.com:3000/", "http://node.example.com:3000"],
  ["HTTPS://node.example.com", "https://node.example.com"],
  ["https://node.example.com:443", "https://node.example.com:443"],
  ["[2001:DB8::5]:3000", "[2001:db8::5]:3000"],
  ["http://[::1]:3000", "http://[::1]:3000"],
])("%p is taken as %p", (typed, stored) => {
  expect(checkClusterHost(typed)).toEqual({ ok: true, host: stored });
  // What is stored is taken again as it is.
  expect(checkClusterHost(stored)).toEqual({ ok: true, host: stored });
});

const INVALID = "preferences.cluster_address_invalid";
test.each([
  ["", INVALID],
  ["   ", INVALID],
  ["*", INVALID],
  ["*.example.com", INVALID],
  ["ftp://node.example.com", INVALID],
  ["://node.example.com", INVALID],
  ["http://", INVALID],
  [":3000", INVALID],
  ["one.example.com:3000,two.example.com:3000", INVALID],
  ["one.example.com two.example.com", INVALID],
  ["node.example.com:3000\n", INVALID],
  ["\tnode.example.com", INVALID],
  ["node\u0000.example.com", INVALID],
  ["node.example.com\u007f", INVALID],
  ["n\u00f6de.example.com", INVALID],
  ["node.example.com\\path", INVALID],
  ["node_1.example.com", INVALID],
  ["-node.example.com", INVALID],
  ["node..example.com", INVALID],
  [`${"a".repeat(64)}.example.com`, INVALID],
  ["a.".repeat(CLUSTER_HOST_MAX_LENGTH), INVALID],
  // Numbers a resolver reads as an address other than the one they show.
  ["2130706433:3000", INVALID],
  ["0x7f000001", INVALID],
  ["010.0.0.5", INVALID],
  ["10.0.5", INVALID],
  ["256.0.0.1", INVALID],
  ["2001:db8::5", INVALID],
  ["[2001:db8::5", INVALID],
  ["[fe80::1%eth0]:3000", INVALID],
  ["[10.0.0.5]", INVALID],
  ["user:pass@node.example.com:3000", "preferences.cluster_credentials"],
  ["http://user@node.example.com", "preferences.cluster_credentials"],
  ["@node.example.com", "preferences.cluster_credentials"],
  ["http://node.example.com:3000/path", "preferences.cluster_extra_parts"],
  ["node.example.com:3000//", "preferences.cluster_extra_parts"],
  ["http://node.example.com:3000/?token=abc", "preferences.cluster_extra_parts"],
  ["node.example.com?", "preferences.cluster_extra_parts"],
  ["node.example.com#part", "preferences.cluster_extra_parts"],
  ["node.example.com:", "preferences.cluster_port_invalid"],
  ["node.example.com:0", "preferences.cluster_port_invalid"],
  ["node.example.com:65536", "preferences.cluster_port_invalid"],
  ["node.example.com:-1", "preferences.cluster_port_invalid"],
  ["node.example.com:3e3", "preferences.cluster_port_invalid"],
  ["https://node.example.com:3000", "preferences.cluster_scheme_port"],
  ["http://node.example.com:443", "preferences.cluster_scheme_port"],
])("%p is refused with %p", (typed, code) => {
  const refused = checkClusterHost(typed);
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.error.code as string).toBe(code);
});

test("a refusal carries nothing of what was typed", () => {
  for (const typed of ["user:fake-for-tests-7q2@node.example.com", "http://node.example.com/?token=fake-for-tests-7q2", "fake-for-tests-7q2 fake-for-tests-7q2", "node.example.com:fake-for-tests-7q2"]) {
    expect(JSON.stringify(checkClusterHost(typed))).not.toContain("fake-for-tests-7q2");
  }
});

test("the environment keeps everything but the list, and takes every spelling of the list out", () => {
  const inherited = { PATH: "/usr/bin", AIDM_ALLOWED_CLUSTER_HOSTS: "a.example.com", aidm_allowed_cluster_hosts: "b.example.com" };
  expect(withClusterHosts(inherited, [])).toEqual({ PATH: "/usr/bin", AIDM_ALLOWED_CLUSTER_HOSTS: "" });
  expect(withClusterHosts(inherited, ["c.example.com"])).toEqual({ PATH: "/usr/bin", AIDM_ALLOWED_CLUSTER_HOSTS: "c.example.com" });
});
