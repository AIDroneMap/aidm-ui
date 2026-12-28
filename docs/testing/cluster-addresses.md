# Trusted cluster addresses

A run can share its work with a cluster, and the machines of that cluster then receive flight photos. **Preferences**, **Trusted cluster addresses** holds the addresses the engine on this computer may use for that. The list is empty until the operator adds one, and an empty list allows no cluster.

- Only the computer that runs AIDM UI can change the list. A device on the local network can read it. Its changes are refused, also with the right passphrase.
- An address is `host[:port]` or `http(s)://host[:port]`. The server follows the engine's own rules (engine 0.5.0, `modules/config.py`) and stores the address in lower case. It refuses a username or password, a path, a query and a comma. A refusal never repeats what was typed. A colon with no port after it is refused too, although the engine accepts it.
- The engine gets the list at its next start, as `AIDM_ALLOWED_CLUSTER_HOSTS`. Saving restarts nothing. The page shows which addresses the running engine uses, and which additions and removals wait.
- The variable is set at every start, also when the list is empty, so a value in the environment of AIDM UI never reaches the engine. A run, a preset or a settings file cannot add an address.
- The list stays the same when the engine is updated or goes back to an earlier version. An engine before task API 2.9.0 does not read the list, and the page says so. While the engine changes version, the page speaks of the version that was started, also before it answers.
- The list covers the engine on this computer only. A remote engine has its own.

## In Settings and Review

For a run that names a cluster address, a notice under **Cluster address** in Settings and among the warnings in Review says what the engine will do with it. It appears from task API 2.9.0 on. An earlier engine checks no list, and its warning is unchanged.

- For the engine on this computer, the notice compares the address with the list the running engine was started with. It tells apart an address that is allowed, one that is in no list, one that was added and waits for the next engine start, one that was removed and is still allowed until then, and a list AIDM UI does not know.
- The comparison follows engine 0.5.0: scheme, host and port must match, `http` means port 80 and `https` port 443 when no port is given, and `https` goes with port 443 only. The option takes a name or an IPv4 address, with no username. An IPv6 address is refused there, although the list can hold one.
- For a remote engine, the notice says that its operator decides. AIDM UI never says whether that engine allows the address.
- The notice links to Preferences in another tab, so the edits of the run stay. Every press uses the same tab. It adds no address by itself. The list comes with the review of the run, so a change made in Preferences shows after **Review and start** or **Reload review**.
- Where Settings and Review only show the value, what follows the port is left out, because it can hold a token. An address that cannot be read shows as `...`.
- The field **Cluster address** follows the same rule when the address comes from a preset, a settings file, **Run again** or an earlier visit. It then shows the scheme, the name and the port, and cannot be edited in place, because an edit of the shown text would lose the hidden part. The run keeps the whole address. **Replace the address** empties the field for another one. Leaving it empty at that point changes nothing.
- While an address with such a part is typed or pasted, the field is a password field: the browser shows dots and gives a screen reader dots too. The text under it, which a screen reader reads as its description, shows the address without that part. The field turns into one at the first character that cannot belong to a scheme, a name or a port. A username, or a password of up to five digits, reads like a name or a port and therefore shows until such a character follows it, at the latest the `@`. The keys, the caret and undo work as in any password field, so the covered text cannot be copied. The whole address leaves the field when the focus does.
- The password field carries `autocomplete="new-password"`, which asks the browser to fill in no saved login. A browser may still offer to save what was typed.

## Evidence

- `server/settings/cluster-hosts.test.ts` checks accepted and refused addresses and the environment an engine gets.
- `server/settings/routes.test.ts` checks saving, the refusals and what they leave out of the answer and the log, the limit, and the refusal of a request from the network with a valid session.
- `server/local-engine/cluster-hosts.test.ts` checks changes across restarts, reattachment, a crash, an update and the way back, what the page shows while each is in progress, with another value in the environment.
- `server/packages/container-package.test.ts` checks the Podman, Docker and Apple command lines. `server/runtimes/real-runtimes.test.ts` reads the environment of a program in a real Podman and a real Docker container, in CI. `server/packages/native-package.test.ts` reads the environment of a started process on Linux.
- `web/src/preferences/ClusterHosts.browser.test.ts` drives the section by keyboard in both themes and checks contrast, focus and the live state.
- `shared/cluster-address.test.ts` checks the comparison on the cases of the engine's own test, the saved changes that wait, and that a shown address holds no token.
- `server/projects/project-runs.test.ts` checks what the review says about the list for a local, a remote and an earlier engine.
- `web/src/sections/review/ClusterNotice.browser.test.ts` drives Settings and Review by keyboard in both themes: an edit, additions and removals across engine starts, a change of engine, a saved preset, a settings file and **Run again**. It checks that the field, the page and the accessibility tree hold no token before, with and after the focus. While an address is typed, pasted and edited, and the focus is still on the field, it checks that a screen reader gets dots and the address without the token. It also checks that the address can be replaced by keyboard, and that the review and the task of a fake engine get the whole address.
- `web/src/sections/settings/SettingsGroups.test.tsx` checks the field for an address with a username and password, and for one with nothing to hide.

These tests use invented addresses and send no photos. They start no real engine.
