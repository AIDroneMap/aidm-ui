# Catalogue sources and the option lists

The catalogue follows the engine's 90 arguments, including positional `name`. Its facts come from [the engine declarations at v0.5.0](https://github.com/AIDroneMap/aidm/blob/v0.5.0/modules/config.py). Help is kept out of the shared facts. Explanations belong in the translation file under issue #66.

The API converts declarations into a `/options` array with `name`, `type`, `value`, `domain` and `help`. Defaults are strings. Choices use type `enum`. See [the conversion and validation source](https://github.com/AIDroneMap/aidm-api/blob/4cd431575a2186d7733ba20cf882543ec864a7b9/libs/odmInfo.js) and [the endpoint](https://github.com/AIDroneMap/aidm-api/blob/4cd431575a2186d7733ba20cf882543ec864a7b9/index.js#L661).

## The recorded 2.9.0 engine list

The recorded response in `test-support/fixtures/task-api-2.9.0-options.json` is what the `/options` route of the released [API 2.9.0](https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.0) answers with engine 0.5.0 behind it. It was recorded on 28 December 2026 on a disposable Linux x64 machine with 16 cores, from the CPU container image `ghcr.io/aidronemap/aidm-api@sha256:05e1590fb3e4c8fbdc5492e30c39885354934dfb7afd0d69b2ac3abc687af2f2`. The container ran in live mode with its default settings, so the API asked the engine itself for its options. The same container's `/info` named API 2.9.0 and engine 0.5.0.

The answer lists the same 80 options as the 2.7.0 list below, in the same order, and matches the catalogue exactly. These are the only differences between the two:

| Option | Difference in 2.9.0 |
| --- | --- |
| `pc-quality` | New choice `ultra-plus`, before `ultra`. The default stays `medium`. The help names the 42 megapixel rule. |
| `feature-quality` | The help names the 42 megapixel rule. The choices are the same. |
| `split-overlap` | The help says when photos without GPS are left out. |
| `sm-cluster` | The help names the list of allowed addresses. |
| `max-concurrency` | The default is the core count of the recording machine, 16 in place of 8. |

The stand-in task API serves this list whatever version a test gives the stand-in. A test that needs an older engine gives the stand-in the 2.7.0 list.

## The recorded 2.7.0 engine list

The recorded response in `test-support/fixtures/task-api-2.7.0-options.json` is what the `/options` route of a released API 2.7.0 package answers when a real engine runs behind it. It was recorded on 2 November 2026 on a disposable Linux x64 machine, from the released package of [tag v2.7.0](https://github.com/AIDroneMap/aidm-api/releases/tag/v2.7.0) (commit `967a4e70997de6e303565f2d732335163e4ba08e`), CPU container image `ghcr.io/aidronemap/aidm-api@sha256:a16acea2c75ab17204748fe3e28a19df5ec18c0c1f3af875cdc371158876e7e3`, which carries engine 0.2.0. The container was started the way aidm-ui starts it, from its config file on a loopback port, in live mode and not in test mode, so the API asked the engine itself for its options. The answer lists 80 options and passes the drift check with no exception. It stands for an engine without `ultra-plus`. Its point cloud quality row is marked as different from the catalogue and offers only the choices the engine reports.

## The bundled test-mode list

A package started in test mode does not ask an installed engine. It reads [the option fixture bundled in its release](https://github.com/AIDroneMap/aidm-api/blob/4cd431575a2186d7733ba20cf882543ec864a7b9/tests/odm_options.json), then converts it through the same code as a live engine. See [the test-mode branch](https://github.com/AIDroneMap/aidm-api/blob/4cd431575a2186d7733ba20cf882543ec864a7b9/libs/odmRunner.js#L110). The released 2.7.0 package bundles that fixture as Git blob `7b897173fddd91a5165424fcce7c2f00cfb6c69b`. No copy of the bundled list lives in this repository; only its four differences from the recorded list do.

The bundled fixture predates four current options and still contains four retired ones. The drift check permits exactly these differences for that bundled list:

| Missing shown options | Unexplained retired options |
| --- | --- |
| `gps-z-offset` | `build-overviews` |
| `matcher-order` | `pc-rectify` |
| `report-units` | `pc-tile` |
| `sfm-no-partial` | `texturing-skip-local-seam-leveling` |

The runtime route hides missing options and shows unexplained options, as it does for every engine. The baseline changes only the drift check. Any further addition or missing shown option fails. A refreshed bundle also fails until this baseline is updated. The [bundle of API 2.9.0](https://github.com/AIDroneMap/aidm-api/blob/v2.9.0/tests/odm_options.json), Git blob `c02f2135243f8c953757b72aafd97386e597ad2a`, has new content for `sm-cluster` and `pc-quality` and the same four names missing and four retired. A list a real engine reported has no exception of its own: it must match the catalogue exactly.

The drift check keys its exception by the list it ran against, not by API version. `assertCatalogueDrift(options, version, "test-mode")` permits the four differences above for the bundled list at any version. The kind `"engine"` permits nothing.

## The live check in CI

Two CI jobs run the real task API through the native package, one on Linux and one on Windows. Both start the released package pinned to 2.9.0, in test mode. They ask the reconciliation route and apply the drift check with the kind `"test-mode"`. They also check that the bundled list offers `ultra-plus` for `pc-quality`. The Linux job starts a task with that value and reads it back from the task API.

Test mode starts no engine. The task API answers from its bundled list and stands in for the processing. So the jobs prove that the pinned package installs, runs and passes options on, and that the exception still matches the bundled list. They do not prove what engine 0.5.0 does with a value.

Real engine coverage is separate. The recorded 2.9.0 list above comes from engine 0.5.0 itself. A [full installation and sample run](https://github.com/AIDroneMap/aidm-ui/pull/213#issuecomment-8143303408) on 28 December 2026 processed the sample photos with engine 0.5.0 on Linux x64 with the processor package. It used the sample settings. No recorded run has processed a flight with `ultra-plus`.

## Validation

Task creation fetches the selected engine's current option list before sending a create request. Values must use their declared scalar types. Validation covers enum membership, numeric ranges and comparisons, positive and negative numbers, percentages, JSON, strings and paths. Unknown names, repeated names and unsupported domain grammar are refused with a message code. An engine refusal after validation keeps the engine's error text, with the token removed.

The catalogue never overrides an engine's type, domain or default. Reconciliation marks each differing field, except the default of `max-concurrency`, which the engine takes from the machine's processor count. Since ADR 0012 no option the task API offers is hidden by name. The ten engine arguments it does not offer sit in the catalogue's bin "not offered by the task API" and never become rows. The count check in `server/options/reconcile.test.ts` asserts that the recorded 2.9.0 list gives one explained row per option.
