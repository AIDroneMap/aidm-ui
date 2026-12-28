import { isIPv4, isIPv6 } from "node:net";
import type { ApiError } from "../../shared/api-error.ts";
import { CLUSTER_HOST_MAX_LENGTH, PORT_MAX, PORT_MIN } from "../../shared/api-types.ts";

/** The variable the engine reads its list of cluster addresses from. The task API hands it on, and no task can set it. */
export const CLUSTER_HOSTS_VARIABLE = "AIDM_ALLOWED_CLUSTER_HOSTS";

export type ClusterHostCheck = { ok: true; host: string } | { ok: false; error: ApiError };

function refuse(code: ApiError["code"], data: Record<string, unknown> = {}): ClusterHostCheck {
  return { ok: false, error: { code, data } };
}

/** One part of a name: letters, digits and inner hyphens, as in the engine's own check of a cluster address. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A last part a resolver reads as a number, so the whole must be a plain IPv4 address or it means another machine than it shows. */
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]*)$/;

function isHostName(host: string): boolean {
  if (host.startsWith("[")) {
    const inner = host.slice(1, -1);
    // isIPv6 alone takes a zone, such as "%eth0", which means something on one computer only.
    return host.endsWith("]") && /^[0-9a-f:.]+$/.test(inner) && isIPv6(inner);
  }
  const labels = host.split(".");
  if (host.length > 253 || !labels.every((label) => LABEL.test(label))) return false;
  return !NUMERIC_LABEL.test(labels[labels.length - 1] as string) || isIPv4(host);
}

/**
 * Checks one address the operator typed against the engine's rules (engine
 * 0.5.0, modules/config.py: cluster_url_allowed) and returns it in the one
 * form that is stored: host[:port] or http(s)://host[:port], in lower case.
 * What the engine would skip is refused here, so the list never shows an
 * address that has no effect. The refusal never repeats the text, which may
 * hold a password.
 */
export function checkClusterHost(input: string): ClusterHostCheck {
  const invalid = refuse("preferences.cluster_address_invalid");
  const text = input.replace(/^ +| +$/g, "").toLowerCase();
  // Printable ASCII only: the engine compares the text, and a comma would make two entries of one.
  if (text === "" || text.length > CLUSTER_HOST_MAX_LENGTH || /[^\x21-\x7e]|[,\\]/.test(text)) return invalid;
  if (text.includes("@")) return refuse("preferences.cluster_credentials");

  const [, scheme, rest = ""] = /^(?:([^/?#]*):\/\/)?(.*)$/.exec(text) ?? [];
  if (scheme !== undefined && scheme !== "http" && scheme !== "https") return invalid;
  const authority = rest.replace(/\/$/, "");
  if (/[/?#]/.test(authority)) return refuse("preferences.cluster_extra_parts");

  const parts = /^(\[[^\]]*\]|[^:[\]]*)(?::([^:]*))?$/.exec(authority);
  const host = parts?.[1] ?? "";
  if (parts === null || !isHostName(host)) return invalid;
  const prefix = scheme === undefined ? "" : `${scheme}://`;
  if (parts[2] === undefined) return { ok: true, host: `${prefix}${host}` };

  const port = Number(parts[2]);
  if (!/^\d+$/.test(parts[2]) || port < PORT_MIN || port > PORT_MAX) {
    return refuse("preferences.cluster_port_invalid", { min: PORT_MIN, max: PORT_MAX });
  }
  // The engine uses https on port 443 and http on every other port, and refuses the other pairs.
  if (scheme !== undefined && (scheme === "https") !== (port === 443)) return refuse("preferences.cluster_scheme_port");
  return { ok: true, host: `${prefix}${host}:${port}` };
}

/**
 * The environment of a program that aidm-ui starts as the engine: the
 * inherited one, with the saved list as the only list. Windows takes a
 * variable's name in any case, so every spelling of it is left out.
 */
export function withClusterHosts(inherited: Record<string, string | undefined>, hosts: readonly string[]): Record<string, string | undefined> {
  const kept = Object.entries(inherited).filter(([name]) => name.toUpperCase() !== CLUSTER_HOSTS_VARIABLE);
  return { ...Object.fromEntries(kept), ...clusterHostsEnv(hosts) };
}

/** The variable as an engine gets it. It is set even when the list is empty, so nothing else can fill it. */
export function clusterHostsEnv(hosts: readonly string[]): Record<string, string> {
  return { [CLUSTER_HOSTS_VARIABLE]: hosts.join(",") };
}
