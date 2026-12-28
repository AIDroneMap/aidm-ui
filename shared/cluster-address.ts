// Whether the engine sends photos to the cluster address of a run. The rules are those of engine 0.5.0:
// https://github.com/AIDroneMap/aidm/blob/v0.5.0/modules/config.py (url_string and cluster_url_allowed)
import type { OptionValue } from "./option-catalogue.ts";

/** Who holds the list of clusters that may receive photos, for an engine that checks one. */
export type ClusterList =
  /** `applied` is what the running engine was started with, null when aidm-ui does not know it. `saved` is what the next start gives it. */
  | { heldBy: "this_computer"; saved: readonly string[]; applied: readonly string[] | null }
  /** Only the operator of that engine can see its list. */
  | { heldBy: "remote_operator" };

export const CLUSTER_ANSWERS = [
  /** The engine takes no address written like this, whatever its list says. */
  "address", "scheme_port",
  "remote", "unknown", "allowed", "removed", "waits", "unlisted",
] as const;
export type ClusterAnswer = (typeof CLUSTER_ANSWERS)[number];

/** The answers after which the engine stops the run before it contacts the cluster. */
export const CLUSTER_REFUSALS: ReadonlySet<ClusterAnswer> = new Set(["address", "scheme_port", "waits", "unlisted"]);

/** An address the option takes: a name or an IPv4 address, with no username. A token may follow, as in "/?token=...". */
const ADDRESS = /^(https?):\/\/([a-z0-9.-]+)(?::(\d+))?(\/|[/?]\S+)?$/i;
/** An entry of the list: host[:port], or the same after http:// or https://. */
const ENTRY = /^(?:(https?):\/\/)?([^:/]+)(?::(\d+))?$/i;

const portOf = (scheme: string, port: string | undefined) => port === undefined ? (scheme === "https" ? 443 : 80) : Number(port);

function parseAddress(address: string) {
  const [, scheme, host, port, rest] = ADDRESS.exec(address) ?? [];
  if (scheme === undefined || host === undefined || Number(port ?? 0) > 65535) return null;
  return { scheme: scheme.toLowerCase(), host: host.toLowerCase(), port: portOf(scheme.toLowerCase(), port), rest: rest ?? "" };
}

/** What the engine answers to a run that names this cluster address. */
export function clusterAnswer(address: string, list: ClusterList): ClusterAnswer {
  const target = parseAddress(address);
  if (target === null) return "address";
  if ((target.scheme === "https") !== (target.port === 443)) return "scheme_port";
  if (list.heldBy === "remote_operator") return "remote";
  if (list.applied === null) return "unknown";
  const holds = (entries: readonly string[]) => entries.some((entry) => {
    const [, scheme = target.scheme, host, port] = ENTRY.exec(entry) ?? [];
    return host?.toLowerCase() === target.host && scheme.toLowerCase() === target.scheme && portOf(target.scheme, port) === target.port;
  });
  if (holds(list.applied)) return holds(list.saved) ? "allowed" : "removed";
  return holds(list.saved) ? "waits" : "unlisted";
}

/**
 * The value of an option where it is only shown. A cluster address may carry a token or a password,
 * so only its scheme, host and port are shown, and nothing of an address that cannot be read.
 */
export function shownOptionValue<T extends OptionValue | undefined>(name: string, value: T): T | string {
  if (name !== "sm-cluster" || typeof value !== "string" || value === "" || value === "None") return value;
  const target = parseAddress(value);
  if (target === null) return "...";
  return target.rest.length > 1 ? `${value.slice(0, -target.rest.length)}/...` : value;
}
