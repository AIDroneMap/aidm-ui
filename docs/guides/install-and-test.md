# Install and test AIDM UI

A pilot's normal installation should be a download, an app to open, and the setup screens. Running a downloaded AIDM UI executable does not require Git, Bun, Node.js or a compiler.

**Current status: pre-alpha, not for use.**

## Get a release

Open the [releases page](https://github.com/AIDroneMap/aidm-ui/releases) and follow the install steps of the newest release.

This guide describes [AIDM UI 0.3.1](https://github.com/AIDroneMap/aidm-ui/releases/tag/v0.3.1). It offers task API 2.9.1 with engine 0.5.0 at first setup, on Windows 11, Linux and Apple silicon.

Version 0.3.0 offers task API 2.9.0 with the same engine. It can find the 2.9.1 package with **Look for a newer engine now**.

Version 0.2.1 offers task API 2.7.0 with engine 0.2.0 and installs no engine on Windows. On Linux and Mac it can also find the 2.9.1 package with **Look for a newer engine now**. It then lacks the trusted cluster list and the new messages described below, and no recorded test covers that pair. Install 0.3.1 first, then update the engine.

| Computer | File | How to open it |
| --- | --- | --- |
| Apple silicon Mac | `aidm-ui-<version>-mac-apple-silicon.dmg` | Open the disk image, drag AIDM UI onto Applications, and open it from there |
| Linux x86-64 | `aidm-ui-<version>-linux-x64` | Allow the file to run as a program in the file manager, then run it |
| Linux arm64 | `aidm-ui-<version>-linux-arm64` | Allow the file to run as a program in the file manager, then run it |
| Windows x64 | `aidm-ui-<version>-windows-x64.exe` | Open it. On Windows 11, the setup screens check the computer, install the engine and offer the sample job |

The release notes say whether the Mac app is signed by its developer. When it is not, macOS refuses to open it the first time. Choose **Done**, then open System Settings, **Privacy & Security**, and choose **Open Anyway** next to the line about AIDM UI. macOS asks for this once.

On Windows, if Windows says it protected your PC, choose **More info**, then **Run anyway**. The Windows executable is unsigned. This is separate from the engine: AIDM UI installs an engine package only from a signed manifest, and checks that signature itself.

Opening the Mac app starts AIDM UI in the background and opens its interface in the browser. Opening the app again while AIDM UI runs opens the interface again. AIDM UI keeps running until you log out or restart the Mac.

`SHA256SUMS` on the release page holds the checksum of every file.

## Get a test download between releases

1. Open [AIDM UI's CI runs on main](https://github.com/AIDroneMap/aidm-ui/actions/workflows/ci.yml?query=branch%3Amain) in your browser. Sign in to GitHub to download an artifact.
2. Choose a successful run on `main`. Confirm that **Build the four executables** passed, then scroll to **Artifacts**.
3. Download the artifact for your computer from the table below. These artifacts expire after seven days. An expired run is not an install source; choose a newer successful run.
4. Extract the downloaded ZIP into a folder you can keep. It contains the executable, including the interface. The engine is a separate download that the setup screens ask you to approve.

| Computer | Artifact | File inside | Current launch path |
| --- | --- | --- | --- |
| Linux x86-64 | `aidm-ui-linux-x64` | `aidm-ui-linux-x64` | Allow the file to run as a program in the file manager, then run it |
| Linux arm64 | `aidm-ui-linux-arm64` | `aidm-ui-linux-arm64` | Allow the file to run as a program in the file manager, then run it |
| Apple silicon Mac | `aidm-ui-macos-arm64` | `aidm-ui-macos-arm64` | A command-line test executable; the Mac app is on the releases page |
| Windows x64 | `aidm-ui-windows-x64` | `aidm-ui-windows-x64.exe` | Open the extracted executable, then follow the setup screens to check the computer, install the engine and try the sample job on Windows 11 |

Linux file managers differ in how they launch executables. If yours cannot open this file, a desktop launcher is still missing for that setup. The Mac artifact is not a `.app` or `.dmg`, and the Windows artifact is not an installer. A pilot uses a release instead; these test downloads are for testers.

Every build accepts only the publisher's API release key. A build refuses to go ahead while a test key is accepted, unless it is a development build that is never published.

Once started, the executable opens the interface in your default browser. It listens on this computer by default. If the browser does not open, use the address shown by the executable. Keep the app running while using the interface.

## Choose and install an engine

The local engine needs Windows 11 on x86-64 with AVX2, Linux on x86-64-v3 or ARMv8.2-A, or a supported Apple silicon Mac. The setup screens check the computer and explain what is missing. Building the UI for a platform does not establish that its local engine is supported.

### Use the released engine on this computer

The built-in offer is the signed [API 2.9.1](https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.1) package with engine 0.5.0 and manifest sequence 2009001. A new installation gets it without a release check.

1. Complete the setup wizard's computer check and choose **Install on this computer**.
2. Check the offer before you approve the download. It must show 2.9.1 or a later released package. **Runs on** names the package, as the table below explains. Record what your installation offers.
3. Follow any container runtime setup prompts. The wizard supports Podman or Docker on Linux and Apple's container tool on a supported Mac. Windows needs none. Approve only the installation you chose. Wait for the engine to become ready.
4. Open **Engines** and check the reported API and engine versions. They should match the package you selected.

| Computer | Package offered |
| --- | --- |
| Linux x86-64 | The graphics card package when the container tool can hand an NVIDIA card to the engine, otherwise the processor package. After the download, AIDM UI tests the card inside the package. When that test fails, it downloads the processor package instead. |
| Linux arm64, Apple silicon Mac | The processor package for ARM |
| Windows 11 x64 | The CUDA package when the NVIDIA driver answers and is version 576.57 or later, otherwise the processor package. With an older driver, the offer names both versions. Nothing tests the card after the download, and the package does not change by itself. |

To keep the engine off the card, choose **Use the processor only** under **Advanced** in **Engines**. The choice applies at the next install or start.

Signature, compatibility or installation errors are failures to investigate, not checks to bypass. The [milestone record](../milestones/0004-windows-local-engine.md) names what was exercised on each platform with engine 0.5.0. A [new installation, the sample job, an update and the way back](https://github.com/AIDroneMap/aidm-ui/pull/208#issuecomment-8142543364) passed on Linux x86-64 with the processor package. A [new installation and the sample job](https://github.com/AIDroneMap/aidm-ui/pull/218#issuecomment-8161606396) passed on Windows Server 2025 with the processor package and with the CUDA package. These runs used task API 2.9.0. With task API 2.9.1 and AIDM UI 0.3.0, a [new installation, the sample job, an update from 2.9.0 and the way back](https://github.com/AIDroneMap/aidm-ui/issues/217#issuecomment-8165965133) passed on Windows Server 2025 with both packages. With task API 2.9.1 and AIDM UI 0.3.1, a [new installation and the sample job](https://github.com/AIDroneMap/aidm-ui/issues/220#issuecomment-8178472689) passed on Linux x86-64 with the processor package. The next section has the Windows tests of 0.3.1. Apple silicon, Linux arm64 and a graphics card on Linux have no such record yet.

### What was tested on Windows

The [test record](https://github.com/AIDroneMap/aidm-ui/issues/220#issuecomment-8179861069) of 29 December 2026 holds two sample runs on Windows Server and a separate test on Windows 11.

**The sample job on Windows Server 2025.** Two machines ran the published `aidm-ui-0.3.1-windows-x64.exe`. Each started from an empty data folder and installed task API 2.9.1 with engine 0.5.0 through the setup screens.

| | Processor package | CUDA package |
| --- | --- | --- |
| Logical processors | 16 | 8 |
| Memory | 32 GiB | 32 GiB |
| Card and driver | No NVIDIA driver | NVIDIA L4, driver 576.57 |
| Sample job | 73 photos, completed | 73 photos, completed |

On both, six downloads matched the archive: the orthophoto, the surface model, the point cloud, the textured model, the GLB and the PDF report. The map and the 3D model opened. The map showed the orthophoto, and the surface model was a download only. An update from task API 2.9.0 and the way back passed too.

**The CUDA package on Windows 11.** A tester reported a successful test on a 32-core computer with 32 GB of memory and a GeForce RTX 4090D. The tester gave the card's memory as 16 GB. The record does not list the versions, photos or downloads of this test. Only the two runs above show the 73-photo sample and the six checked downloads.

The processor package has no recorded test on Windows 11.

### Update an engine that is already installed

A newer AIDM UI keeps the engine you have until you choose the update.

1. Wait until no run is going on. The engine must be on and answering.
2. Open **Engines**. Under **Engine version**, check the version offered and choose **Update**. The engine stops for a moment while it changes version.
3. Check the versions again. Projects, settings and saved results stay.

**Go back to** the earlier version stands in the same place. AIDM UI keeps one earlier version, so a new installation has none. When the new version does not get ready, AIDM UI starts the earlier one again.

To ask for a later release, open **Preferences**, **Engine updates** and choose **Look for a newer engine now**.

Read [what engine 0.5.0 changes](#what-engine-050-changes) before you compare new results with old ones.

### Use an engine on another computer

Open **Engines**, choose **Add a remote engine**, and enter its name, task API address and token. Choose **Test connection**, then save it. Select that engine in each run's review. The AIDM UI server must be able to reach it. The browser does not connect directly to the engine, and the token stays on the server.

### Let runs use a cluster

Skip this unless you have machines that share the work of a run. The machines of a cluster receive your flight photos, so add only machines you trust.

1. On the computer that runs AIDM UI, open **Preferences**, **Trusted cluster addresses**. Another device on the network can read the list and cannot change it.
2. Enter the full address of the cluster, such as `http://node.example.com:3000`, and choose **Add address**. Use a name or an IPv4 address. Start with `https://` only for port 443, and with `http://` for every other port. Leave out any username, password or path.
3. The engine gets the list at its next start. Saving never restarts it. While no run is going on, turn the engine off and on again in **Engines**, then check that the address shows **In use**. A removed address stays in use until that start too.
4. In the run's **Settings**, open the **Expert** group and enter the same address, `http://node.example.com:3000` in this example, in **Cluster address**. Here `http://` or `https://` is required. The list in Preferences also takes `node.example.com:3000`, but a run with that address stops at the start.
5. Set **Photos per part** to less than the number of photos. Only a run that is split into parts uses the cluster.
6. Read the notice under **Cluster address**, or among the warnings in Review. It says whether the running engine allows the address. After a change in Preferences or an engine start, the notice stays as it was until you check again. Wait until the engine is ready, then choose **Review and start** in Settings or **Reload review** in Review. Neither starts the run.

An empty list allows no cluster. A run, a preset or a settings file cannot add an address to it.

The list covers the engine on this computer only. The operator of a remote engine decides which addresses that engine allows, and AIDM UI cannot see that list. When an engine does not allow the address of a run, the run stops at the start.

The list needs task API 2.9.0 or later. An earlier engine ignores it and can send photos to any address a run names. [Trusted cluster addresses](../testing/cluster-addresses.md) has the full rules.

## First check: the sample job

1. The setup wizard offers the sample job as its last step. Once the sample has run, it is in **Projects**, **Sample project**, **Runs**; before that, open **Preferences** and choose **Run the setup wizard again**. Check the dataset information, then select the ready engine.
2. Start the sample and approve the dataset download. Follow its reported state and log.
3. Wait for the run to finish **and for the result downloads to become available**. An engine finishing does not mean the server has finished saving its archive.
4. Download the archive and an individual output. Check that the ZIP opens and its files are present. Open the orthophoto in a program that reads GeoTIFF, if available.
5. Open the project's **Results**. It opens on the latest run with results. Check the two viewer tiles and their sizes, and the downloads with the whole archive first.
6. Choose **Open the map**. The sample asks for tiles. On Linux, the orthophoto and the surface model are layers. On Windows Server 2025, engine 0.5.0 [left the tile folders empty](https://github.com/AIDroneMap/aidm/issues/347), so the map showed the orthophoto from its GeoTIFF, and the surface model was a download only. The issue is closed because the Windows 11 test did not show this fault. If the surface model is missing from your map on Windows 11, report it there with the Windows build and the PROJ lines of the run's log. Pan and zoom, try the layers that are there, and go back with the toolbar.
7. Choose **Open the 3D model** if a GLB was produced. It opens seen from the south, filling most of the view. Orbit and zoom, then choose **Reset view**. Leave the basemap off to check that the viewers need no external tile service.

Do not expect every preset to produce every output. The interface should show the files the engine actually made, or explain that a viewer is unavailable.

## Test your project through each way in

Start with the [public vineyard dataset](https://huggingface.co/datasets/AIDroneMap/aidm-vineyard-small). Keep an extracted copy outside the UI's data folder. Make a new project for each way in; the sample project cannot take other photos.

### Browser upload

On **Projects**, choose **New project** and give it a name. The project opens on **Photos**: select or drop the photos in its upload area. Notes are in **Details**. Wait for preparation to finish. Check the photo count, camera and GPS facts, and any exclusions. In **Settings**, keep the **Quick map** preset, check the selected engine and choose **Review and start**. **Review** opens. Check the photo count, the engine and its facts, the run name, what comes out, the changed options and the warnings, then choose **Start the run**. Reload while uploading to check that already received chunks resume instead of starting over. After completion, repeat the archive and available-viewer checks above.

### Import a folder

On the computer running the UI server, create an empty project and choose **Import a folder** in **Photos**. Enter the full path to the folder holding the photos, not the UI's data folder. Check the included files and photo facts.

With a capable same-machine API, review offers **Let the engine read the photos where they are**. If sharing a new folder requires restarting the local engine, the review says so. Start only while that engine is idle. The imported folder is mounted read-only for a container engine. An engine elsewhere uses a copy instead.

Complete a Quick map run. Repeat with **Copy the photos to the engine** if you want to check both choices. Exclusions, nested photos or duplicate aliases that the API cannot represent also require copy mode. Check that the review preserves the exact selected photos. Do not edit or move originals while a run depends on them.

### Link a ZIP

Create another project, choose **Link a ZIP archive** in **Photos**, and enter a public ZIP URL that the engine can reach. Use **Check and save link** before starting. The pinned sample archive used by this version is:

```text
https://huggingface.co/datasets/AIDroneMap/aidm-vineyard-small/resolve/6af198c9a327e187e088ede6d7c632eb77b50eaa/aidm-vineyard-small-v1.zip
```

Choose Quick map and review the run. Photo facts can be unknown before the engine downloads the ZIP; this is expected. After completion, check the saved photo facts and results. This route asks the chosen engine to fetch the archive, rather than uploading its photos through the browser.

## Check retained runs and settings

1. Open a completed project run and choose **Run again with other settings**. Change an available option, check its explanation and validation, and review the new settings before starting.
2. When the new run's downloads are ready, confirm that the earlier run's settings, log and archive remain available.
3. Save a named preset, export its settings, and import that file again. Review any settings the selected engine cannot use instead of assuming they were applied.
4. Close and reopen the app. Check that project names, notes, settings and completed archives remain.
5. Delete only the test rerun and confirm the earlier run remains. Delete the imported test project and confirm the original folder and its files still exist and their contents have not changed. Uploaded copies and saved results are removed according to the confirmation dialog.

For a stronger preservation check, record the originals' checksums before processing and compare them after deletion. Do not require identical creation-change times: creating hard links can change ctime without changing photo contents.

To test an engine on another physical computer, repeat a project run with that engine selected and record both computers. A second engine instance on one computer does not establish that result.

## What engine 0.5.0 changes

This section covers an update from an older engine. The engine facts come from the releases of [engine 0.4.0](https://github.com/AIDroneMap/aidm/releases/tag/v0.4.0), [engine 0.5.0](https://github.com/AIDroneMap/aidm/releases/tag/v0.5.0) and [task API 2.9.0](https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.0), read on 28 December 2026. [Task API 2.9.1](https://github.com/AIDroneMap/aidm-api/releases/tag/v2.9.1) keeps engine 0.5.0. The screens are the same in AIDM UI 0.3.0 and 0.3.1.

### Photos, positions and capture times

- **Missing positions.** A photo at exactly latitude 0 and longitude 0 counts as a photo without GPS. Cameras often write that when they have no fix. **Photos** counts it under **Without GPS**. The run still uses such photos, unless it is split into parts.
- **Split runs.** When **Photos per part** splits a run and at most one photo in ten has no position, the engine leaves those photos out. When more have none, it does not split the run.
- **Missing heights.** A height that is absent or exactly 0 no longer tilts the model. The engine starts that photo at the height of the nearest photo that has one.
- **Capture times.** A photo with no original time uses its digitized time. The time zone in the photo counts, so dates in the engine's maps and report can move to UTC. **Photos** groups flights by the same times. Stored photo facts stay as they are, so add the photos to a new project to read them by the new rules.
- **Cameras.** The engine reads the camera angles of Skydio, Parrot Anafi and early Autel XT705 photos. It aligns the bands of a DJI Mavic 3M with the calibration in its photos. It knows the rolling shutter of the DJI Mini 5 Pro.
- **Panoramas.** With **Camera lens type** on `auto`, the engine recognises a panorama of the whole sphere from its metadata. It does not treat a partial or cropped panorama this way. A type you choose always wins.
- **File names on Windows.** An engine on Windows stops a run when a photo, a video or its data folder has a letter such as `é` in its name or path, unless that Windows is set to use UTF-8. The run screen names what to rename.

### Ultra Plus

**Point cloud quality** in **Settings** offers `ultra-plus` when the selected engine has it. When any photo is above 42 megapixels, the engine halves the target size of the depth maps for all photos. Ultra Plus skips that halving. Without such a photo it gives the same result as `ultra`.

Ultra Plus takes longer and needs more memory. Settings and Review show the warning. Try it on a small flight first. The default stays `medium`.

**Photo detail quality** has a separate rule for photo matching. Above 42 megapixels it is halved at every setting, and Ultra Plus does not change that.

An older engine does not have this choice. When you switch to one, Settings drops the value and names it.

### Calibration

**Radiometric calibration** needs data that the camera writes into the photos. When no photo carries any, the engine switches calibration off, says so and goes on.

### Warnings on the run screen

These stand under **Reported by the engine**, with the engine's own lines. The log holds the rest.

| Message | What to do |
| --- | --- |
| **The model is probably tilted** | Check heights and slopes before you use the results. The heights in the photos are the likely cause. The engine's own line suggests a `geo.txt` file, which AIDM UI does not take yet. |
| **The engine left out some of the photos or videos** | Read which ones and why. Check that the results still cover your area. |
| **Radiometric calibration was switched off** | Do not use the pixel values as measurements. |

No warning is no proof that the model is level. The engine warns of a tilt only when several signs agree.

### Why a survey can give other results

Results of the same photos can differ from those of an older engine. Do not mix old and new results when you measure change over time. Compute both surveys with the same engine.

- **Position.** All georeferenced outputs move to their true map position. The shift grows with the distance from the centre of the survey.
- **Levelling and reconstruction.** Photos with a missing position or height are aligned in another way. Camera angles and photo pairs are computed in another way.
- **Points far away.** Points further from the cameras than ten times the flight height are left out. The limit is never less than 200 metres. A **Boundary polygon** or **Make a boundary from camera positions** replaces this limit.
- **Points deep down.** Stray points deep below the ground are left out, so rasters can get smaller and false depths go away. In a georeferenced survey, the engine takes the lowest height of its first, sparse reconstruction, leaving aside the lowest 1 percent of the points. The limit lies 20 metres below that, or a quarter of the flight height if that is more. There is no such limit when the engine cannot work out the flight height, or when the coordinate system of the survey is not in metres. Ground control points in feet still get the limit, because the engine converts them to metres. **The real bottom of a deep and narrow pit or shaft can go with them.** A boundary does not change this, and no setting turns it off. When the limit is used, the log says how many points were left out and below which height. Check that line, and the depth, before you use a pit for a volume.
- **Orthophoto.** The simpler surface under it can come out a little different, and the orthophoto with it.
- **Multispectral and thermal.** The bands can lie on each other in another way. Calibrated multispectral orthophotos without a thermal band mark empty areas as no data.

### Compute a finished survey again

Saved results never change by themselves. An update does not touch them.

To compute a survey with the new engine, open the project's **Settings**, choose the preset and options, then choose **Review and start**. That starts a new task on the engine. The earlier run keeps its settings, log and saved archive, so you can compare the two.

**Run again with other settings** is not the same. On the same engine it continues in the engine's copy of the earlier run, and stages that the change does not touch keep their old output.

### Restart a run and wait for its results

- **Retry** starts a failed or cancelled run again as a new run. From engine 0.4.0, a retry on the same engine keeps the finished stages, and the stage that was stopped starts over. The cancelled run stays cancelled.
- An engine before 0.4.0 keeps no record of the stop. After an update, start a new run from **Settings** in place of a retry of such a run.
- From task API 2.9.0 on, a quick **Retry** after a cancel can show **Waiting for the previous run to stop**. The new run starts by itself when the earlier one has ended.
- With **Reduce disk space use**, a retry that needs a deleted file repeats the run from matching the photos.
- Results are ready when the downloads appear, not when the engine ends. Until then the run shows **Fetching results**. If it shows **Could not fetch results.**, choose **Try fetching results again**. A cancelled run has no archive.

### The two kinds of 3D Tiles

Turn on **3D Tiles** in **Settings** to get files for a program that reads that format. There are two sets:

| Set | Folder in the archive | What it holds |
| --- | --- | --- |
| **3D Tiles of the model** | `3d_tiles/model` | The surface with the photos on it. Without a full 3D model, it is the simpler model used for the orthophoto, and Review says so. |
| **3D Tiles of the point cloud** | `3d_tiles/pointcloud` | The points |

Review lists the sets the settings ask for. A run that is split into parts makes no tiles of the model, because the engine does not join the 3D models of the parts. It can still make those of the point cloud, unless **What to merge** leaves the point cloud out. **Results** names the sets that are in the archive and marks an incomplete one. Download **All results (archive)**, unpack it and open `tileset.json` from the folder. The viewers in AIDM UI do not open these files. They are not the map tiles of the orthophoto either.

Calibrated multispectral runs and thermal runs now get tiles of the model too. Their values are changed to 8 bits for display, so measure in the orthophoto, not in the tiles.

## Record a pass or a failure

Keep the UI commit or CI run, OS and processor, API and engine versions, manifest sequence for a managed install, the input dataset and each step's outcome. Record any missing viewer output separately from a viewer failing to open an output that exists. Link the actual result and describe anything skipped. Do not infer speed, memory use or a queue position from the test.

For a failure, keep the visible error and review the logs described in the [README](../../README.md#logs-for-a-bug-report). Inspect logs for local paths before sharing them. Do not post tokens, photos or result archives in a public issue. Turn off the local engine from **Engines** when the test is finished.

## For contributors only

These commands are for building and checking the source. They are not a pilot's installation steps.

Install the Bun version pinned in `scripts/ci/install-bun.sh`, currently 1.4.4, and Chrome or Chromium for the browser tests. Then:

```sh
git clone https://github.com/AIDroneMap/aidm-ui.git
cd aidm-ui
bun install --frozen-lockfile
bun run typecheck
bun test
```

If the browser is not discovered automatically, set `CHROME_BIN` or `CHROMIUM_BIN` to its executable. The source suite does not run the real runtime or native API checks unless their environment flags are enabled. CI runs those separately; see [the workflow](../../.github/workflows/ci.yml). They do not replace the real processing checks above.

A private development executable for Linux x64 can be built with:

```sh
bun scripts/build.ts --development linux-x64
```

The output is `dist/aidm-ui-linux-x64`. Other target names are `linux-arm64`, `macos-arm64` and `windows-x64`; the Windows file has an `.exe` suffix. The development flag skips the check that refuses a test key, and must not be used to publish a release. No key, signing rule or release setting needs to change to follow this guide.

For frontend development, `bun run dev` builds the interface and starts the source server. For real processing acceptance, use a machine with the engine runtime and follow the repository's testing rules.
