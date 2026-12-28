# Milestone 4: the local engine on Windows

Specification [#175](https://github.com/AIDroneMap/aidm-ui/issues/175) brings the local engine to Windows 11. Issue [#197](https://github.com/AIDroneMap/aidm-ui/issues/197) brings task API 2.9.0 with engine 0.5.0. Every ticket of both has merged, except this release, [#182](https://github.com/AIDroneMap/aidm-ui/issues/182). The last one, the Windows start fix [#218](https://github.com/AIDroneMap/aidm-ui/pull/218), merged on 28 December 2026. Its [CI run on main](https://github.com/AIDroneMap/aidm-ui/actions/runs/52368085314) passed every job.

The interface of milestone 3 (`docs/milestones/0003-desktop-class-interface.md`) stays. AIDM UI moves to version 0.3.0 with this record.

## What it delivers

- On Windows 11 on an x86-64 processor with AVX2, the setup screens check the computer, install the engine and offer the sample job. They need no container tool. Windows 10, Windows on ARM and a processor without AVX2 are refused with the requirement.
- The offer is the CUDA package when the NVIDIA driver answers and is version 576.57 or later. Otherwise it is the processor package. With an older driver, the offer names both versions.
- The engine on Windows listens on this computer only and opens no console window. AIDM UI finds its running engine again after a restart, and switching the engine off ends every process it started.
- Every new installation is offered task API 2.9.0 with engine 0.5.0, manifest sequence 2009000, without a release check. An installed engine stays until the operator chooses **Update**, and the way back stays.
- Photos follows engine 0.5.0 for capture times and missing positions. Settings offers Ultra Plus for point cloud quality with its cost warning.
- The run screen shows what the engine warns of, and the wait when a run restarts right after a cancel. Results tells the 3D Tiles of the model from those of the point cloud.
- Preferences holds the list of cluster addresses that may receive flight photos from the engine on this computer. It starts empty. Settings and Review say whether a run's address is allowed.

`docs/guides/install-and-test.md` explains each of these to the operator.

## What merged

| Ticket | Pull request | Merged | What |
| --- | --- | --- | --- |
| #176 | [#183](https://github.com/AIDroneMap/aidm-ui/pull/183) | 6 November | The `windows-x64-cuda` variant and the driver floor in the manifest |
| #177 | [#187](https://github.com/AIDroneMap/aidm-ui/pull/187) | 5 November | The machine check on Windows 11 |
| #178 | [#190](https://github.com/AIDroneMap/aidm-ui/pull/190) | 6 November | The engine package offer on Windows |
| #179 | [#185](https://github.com/AIDroneMap/aidm-ui/pull/185) | 6 November | The native package on Windows: start, ownership, stop |
| #181 | [#184](https://github.com/AIDroneMap/aidm-ui/pull/184) | 5 November | The firewall sentence, the release notes and the guide for Windows |
| #186 | [#192](https://github.com/AIDroneMap/aidm-ui/pull/192) | 6 November | Uploaded photos from a data folder under a short 8.3 name |
| #191 | [#193](https://github.com/AIDroneMap/aidm-ui/pull/193) | 6 November | Windows machine facts in the real task API test |
| #180 | [#194](https://github.com/AIDroneMap/aidm-ui/pull/194) | 6 November | The real task API test on Windows in CI |
| #188 | [#189](https://github.com/AIDroneMap/aidm-ui/pull/189) | 5 November | Neutral addresses in ADR 0006 |
| #199 | [#207](https://github.com/AIDroneMap/aidm-ui/pull/207) | 28 December | Photo times and missing positions by the rules of engine 0.5.0 |
| #200 | [#209](https://github.com/AIDroneMap/aidm-ui/pull/209) | 28 December | Ultra Plus and the help for the quality options |
| #204 | [#211](https://github.com/AIDroneMap/aidm-ui/pull/211) | 28 December | 3D Tiles of the model told from those of the point cloud |
| #203 | [#210](https://github.com/AIDroneMap/aidm-ui/pull/210) | 28 December | Engine warnings and restart waits on the run screen |
| #198 | [#208](https://github.com/AIDroneMap/aidm-ui/pull/208) | 28 December | Task API 2.9.0 with engine 0.5.0 at first setup |
| #205 | [#213](https://github.com/AIDroneMap/aidm-ui/pull/213) | 28 December | CI's real task API jobs pinned to 2.9.0 |
| #201 | [#212](https://github.com/AIDroneMap/aidm-ui/pull/212) | 28 December | Trusted cluster addresses in Preferences |
| #202 | [#214](https://github.com/AIDroneMap/aidm-ui/pull/214) | 28 December | The cluster notice in Settings and Review |
| #206 | [#215](https://github.com/AIDroneMap/aidm-ui/pull/215) | 28 December | The operator guide for engine 0.5.0 |
| [#217](https://github.com/AIDroneMap/aidm-ui/issues/217) | [#218](https://github.com/AIDroneMap/aidm-ui/pull/218) | 28 December | The Windows engine starts from its separate data folder |
| #182 | this record's pull request | | This record, the changelog cut and version 0.3.0 |

## How each part was tested

CI ran the unit tests and the Chromium journeys on every pull request, built the four executables and smoke tested the Linux x64 one. Since #194 it also runs the real task API on Windows, beside the Linux job. Both use test mode, which starts no engine.

| Part | Tests in the repository | Real task API in test mode |
| --- | --- | --- |
| Manifest (#183, #208) | The parser and signature tests, the exact release bytes, the offer on each platform, the update and the way back | |
| Machine check and offer (#187, #190) | Recorded Windows inputs, driver versions around the floor, the refusals, the wizard cards | |
| Native package on Windows (#185) | The program name, the config, ownership from recorded command lines, the stop | Install, sample, restart and switch off on Linux and Windows |
| Start from a separate data folder (#218) | The copied helper on start, update and the way back, and the refused layouts | The copy compared with the package on Windows. Test mode never calls the helper |
| Uploaded photos on Windows (#192, #193) | Recorded file identities, the short name, links and changed photos refused | A project run from uploaded photos on Windows |
| Windows texts (#184) | Preferences markup and release notes | |
| Photos (#207) | Times, offsets, positions and flights | |
| Quality options (#209) | The option list recorded from engine 0.5.0, the warnings, the values sent, keyboard journeys | `ultra-plus` offered on both systems and sent on Linux (#213) |
| Run screen (#210) | The warnings, the waits, cancel and restart, a browser journey | |
| 3D Tiles (#211) | Test archives, and a journey in both themes | |
| Cluster addresses (#212, #214) | The address rules, restarts and updates, the launch commands, journeys in both themes. `docs/testing/cluster-addresses.md` names them | |

## Full runs on Linux

These ran on disposable Linux x64 machines on 28 December 2026: AMD EPYC, 16 virtual CPUs, 32 GB, Docker 29.7.0. Each installed the processor package of task API 2.9.0 with engine 0.5.0 from manifest sequence 2009000 and completed the sample. The archive passed its integrity check, and the orthophoto, surface model, point cloud, GLB and PDF downloads matched it byte for byte.

| Pull request | Head | Also checked |
| --- | --- | --- |
| [#208](https://github.com/AIDroneMap/aidm-ui/pull/208#issuecomment-8142543364) | `ba9903d` | Setup from an empty data folder, an update from 2.7.0 and the way back, with a project kept |
| [#210](https://github.com/AIDroneMap/aidm-ui/pull/210#issuecomment-8142440183) | `2c47736` | A cancel and an immediate retry, the reported wait, the calibration warning |
| [#212](https://github.com/AIDroneMap/aidm-ui/pull/212#issuecomment-8143448093) | `7f8d9a8` | The cluster list across engine starts, an update and the way back, with an invented address |
| [#213](https://github.com/AIDroneMap/aidm-ui/pull/213#issuecomment-8143303408) | `a635110` | Setup from an empty data folder without a release check |

## Full runs on Windows

The first try, on the candidate `b764f73`, failed on both machines. Task API 2.9.0 looks for `helpers\odm_python.bat` in its working folder, and the file is only in the package, so the engine never became ready ([aidm-api#145](https://github.com/AIDroneMap/aidm-api/issues/145)). [#218](https://github.com/AIDroneMap/aidm-ui/pull/218) fixes that in AIDM UI: before each start it copies that one file from the package it starts into the engine data folder.

Both runs then passed on 28 December 2026. The [record](https://github.com/AIDroneMap/aidm-ui/pull/218#issuecomment-8161606396) has the details. They cover the machine check of #177, the offer of #178, the native package of #179 and the fix of #217 on a real Windows.

- **Build.** Each machine built `e0ab906`, the head of #218, which merged with the same files, in release mode with Bun 1.4.4 and the `package.json` of `7011668`, which only sets the version to 0.3.0. Both executables had the SHA-256 `7e9cfdf937c572d71927f76f3344f8d3027b2938cacfbce2b94acf1fe2ca40c9`.
- **System.** Windows Server 2025 Datacenter, build 26100, on an AMD EPYC 7R13 with 32 GiB provisioned. Setup names it Windows 11, because it goes by the build number. The maintainer accepted these machines for this release in [#216](https://github.com/AIDroneMap/aidm-ui/issues/216).
- **Versions.** Task API 2.9.0 and engine 0.5.0 from the built-in manifest, sequence 2009000. No test mode.

| | Without a graphics card | With an NVIDIA card |
| --- | --- | --- |
| Logical processors | 16 | 8 |
| Card and driver | None | NVIDIA L4, driver 576.57, read by the setup screens |
| Package offered and installed | `windows-x64` | `windows-x64-cuda` |
| What the engine's log says of the card | No CUDA drivers detected | Using GPU for image matching |
| Sample job | 73 photos, completed, results saved | 73 photos, completed, results saved |
| Archive | 248588992 bytes, 157 entries, integrity check passed | 251681134 bytes, 151 entries, integrity check passed |

On both, the setup screens ran in a browser from an empty data folder. The engine served 80 options, Ultra Plus among them. The orthophoto, surface model, point cloud, textured model, GLB and PDF downloads matched the archive. The map and the 3D model opened. After AIDM UI was closed and opened again, it found the same engine process. After the engine was switched off and on, it was ready again and the results were still there.

Both archives lack map tiles. The two tile folders are empty, and the engine's log reports a PROJ database it cannot read ([aidm#347](https://github.com/AIDroneMap/aidm/issues/347)). The map showed the orthophoto from its GeoTIFF, and the surface model was a download only.

No speed or memory figure is claimed anywhere in this milestone.

## Release 0.3.0

`package.json` says 0.3.0, and `CHANGELOG.md` holds every entry since 0.2.1 under `## 0.3.0`. `scripts/changelog.test.ts` checks that the two agree and that every entry names its evidence. The release workflow is unchanged.

After this record merges, the maintainer tags `v0.3.0` on main. The tag run builds the executables, packages the Mac app, opens it on a Mac and drafts the release. It signs and notarizes the Mac app when the release environment holds the certificate and the keys, and the release notes say whether it did. The maintainer publishes the draft.

## Known limits

| Limit | Owner and follow-up |
| --- | --- |
| The published 0.3.0 files are not yet tested. This record covers builds made before the tag | UI maintainer, a pilot test of the published release |
| On Windows, engine 0.5.0 left the map tiles of the sample empty in both runs. The map shows the orthophoto alone, and the surface model is a download only | Engine maintainer, [aidm#347](https://github.com/AIDroneMap/aidm/issues/347) |
| Task API 2.9.0 does not find its Windows helper by itself. The copy that AIDM UI makes covers 2.9.0 and older only | Task API maintainer, [aidm-api#145](https://github.com/AIDroneMap/aidm-api/issues/145) |
| The two Windows runs used Windows Server 2025. No run on Windows 11 itself is recorded | UI maintainer, a run on Windows 11 |
| On Windows, no real run covers an update, the way back, a data folder under a long path, or a project of the operator's own photos. The refusal of a junction in a package was not tried by starting one | UI maintainer |
| The Windows executable is unsigned, so Windows can ask before it opens it the first time | UI maintainer, a signing certificate |
| The packages of task API 2.9.0 for Apple silicon, for Linux arm64 and for an NVIDIA card on Linux have no recorded run | UI maintainer, a run on each |
| On Windows, a native engine reads imported folders in place only from the drive that holds the data folder. A folder on another drive needs **Copy the photos to the engine**. This is read from the code. No run tried it | UI maintainer |
| On Windows nothing tests the card after the download, and AIDM UI does not change to the processor package by itself. **Use the processor only** does it | UI maintainer |
| The memory and processor limits are not enforced on Windows. The page says so | UI maintainer |
| An engine on Windows stops a run when a photo or folder name has a letter such as `é`, unless that Windows uses UTF-8 | Engine maintainer |
| No recorded run has processed a flight with Ultra Plus | UI maintainer, a flight with photos above 42 megapixels |
| No recorded run has used a real cluster. The checks used invented addresses | UI maintainer, a run with a cluster |
| The tilt warning, the warning about left out inputs and the refusal of a Windows path were tested on lines copied from the sources of the engine and the task API, not in a real run | UI maintainer |
| The 3D Tiles of a run split into parts were tested with test archives | UI maintainer |

Milestone 3's limits "No real native processing run or local Windows engine was checked" and "GPU processing was not exercised" are closed by the two Windows runs above.
