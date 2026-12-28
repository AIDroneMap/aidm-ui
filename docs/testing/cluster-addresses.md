# Trusted cluster addresses

A run can share its work with a cluster, and the machines of that cluster then receive flight photos. **Preferences**, **Trusted cluster addresses** holds the addresses the engine on this computer may use for that. The list is empty until the operator adds one, and an empty list allows no cluster.

- Only the computer that runs AIDM UI can change the list. A device on the local network can read it. Its changes are refused, also with the right passphrase.
- An address is `host[:port]` or `http(s)://host[:port]`. The server follows the engine's own rules (engine 0.5.0, `modules/config.py`) and stores the address in lower case. It refuses a username or password, a path, a query and a comma. A refusal never repeats what was typed. A colon with no port after it is refused too, although the engine accepts it.
- The engine gets the list at its next start, as `AIDM_ALLOWED_CLUSTER_HOSTS`. Saving restarts nothing. The page shows which addresses the running engine uses, and which additions and removals wait.
- The variable is set at every start, also when the list is empty, so a value in the environment of AIDM UI never reaches the engine. A run, a preset or a settings file cannot add an address.
- The list stays the same when the engine is updated or goes back to an earlier version. An engine before task API 2.9.0 does not read the list, and the page says so. While the engine changes version, the page speaks of the version that was started, also before it answers.
- The list covers the engine on this computer only. A remote engine has its own.

## Evidence

- `server/settings/cluster-hosts.test.ts` checks accepted and refused addresses and the environment an engine gets.
- `server/settings/routes.test.ts` checks saving, the refusals and what they leave out of the answer and the log, the limit, and the refusal of a request from the network with a valid session.
- `server/local-engine/cluster-hosts.test.ts` checks changes across restarts, reattachment, a crash, an update and the way back, what the page shows while each is in progress, with another value in the environment.
- `server/packages/container-package.test.ts` checks the Podman, Docker and Apple command lines. `server/runtimes/real-runtimes.test.ts` reads the environment of a program in a real Podman and a real Docker container, in CI. `server/packages/native-package.test.ts` reads the environment of a started process on Linux.
- `web/src/preferences/ClusterHosts.browser.test.ts` drives the section by keyboard in both themes and checks contrast, focus and the live state.

These tests use invented addresses and send no photos. They start no real engine.
