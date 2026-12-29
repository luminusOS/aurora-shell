# GNOME Extensions review notes

This page maps current Shexli findings to their source owners for manual review of the production ZIP. It applies the [GNOME Extensions review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) to the current Shexli output; it is not a replacement for that output or a rule-ID allowlist.

## Current baseline

On 2026-12-28, after the simplified modules were reviewed, the production ZIP reported six findings: one version-validation error, four warnings, and one manual-review item. They come from the same rules as in the scan of 2026-10-25. The installed Shexli entry point could not import its package, and tree-sitter 0.26 crashed during analysis. The complete scan used `uvx --python 3.13 --from shexli --with 'tree-sitter==0.25.2' shexli dist/target/aurora-shell@luminusos.github.io.shell-extension.zip --format json`. These tool dependencies are isolated from the project.

| Rule | Classification | Affected files or owners | Decision |
| --- | --- | --- | --- |
| `EGO-A-005` | Expected manual review | `capture/captureOcrSession.js` | Accepted for the declared local clipboard features below. Annotated screenshots reach the clipboard through the Shell's own `captureScreenshot()`. Clipboard History uses Mutter's selection API and still requires manual review. |
| `EGO-X-006` | Accepted warning for current logger | `core/logger.js` | `lookupByURL(import.meta.url)` obtains this extension's name and UUID for structured logging inside a shared module that has no Extension instance. It creates no object or lifecycle state. Revisit if GNOME provides a context-free structured logging identity or logger context is refactored. |
| `EGO-L-002` | Ownership-transfer false positive | `capture/captureOcrSession.js`, `capture/captureOverlay.js`, `dock/monitorDock.js` | The button and the panel of the text recognition, and the container of a dock, are destroyed by the `LifecycleScope` of their owner. `_discardText()` takes the text entry out of its field and only then destroys it, because destroying it moves the focus, which would commit the text. |
| `EGO-L-005` | Actor/owner lifetime false positive | the files of `EGO-L-002` and `dock/fixedIcon.js` | Each owner destroys these actors once, in its scope or its own `destroy()`, and is dropped by its own owner right after. `_discardText()` does clear its field. |
| `EGO-L-003` | Lifecycle-indirection false positive | 41 files, among them Capture Tools, Clipboard, Tray Icons, the dock, Aurora's panel modules, patches, Privacy, themes, and the device service | 82 of 103 locations connect through a `LifecycleScope`. The other 21 connect to an actor or object that the extension itself creates, and that takes its handlers along when it is destroyed. See Lifecycle findings. |
| `EGO-M-004` | Analyzer version ceiling | `metadata.json` | Shexli 0.2.1 rejects every major version above 50 in `analyzer/rules/metadata.py`. The project deliberately targets GNOME 51 and tests it in the GNOME 51 Toolbox. Keep the declared target; this scan cannot certify its version field until the analyzer supports it. |

Do not copy these decisions to a new line automatically. A future scan is accepted only after the reported source owner, teardown path, and package behavior are traced again.

## Wiggle Cursor

The only Wiggle Cursor locations are five of `EGO-L-003`, all of them `scope.connect()` calls in `desktop/wiggleCursor/wiggleCursor.js`. `disable()` disposes of the module's scope, which removes the settle timeout, disconnects every signal, and runs `_restore()`. That one cancels transitions, drops the sprite content and releases only this module's cursor-visibility and seat-unfocus inhibitions. Destroying `_overlay` destroys `_sprite`. The scalable cursor lookup in `vectorCursor.ts` reads small theme files asynchronously and imports `Rsvg` on first use, so a missing typelib only leaves the module inactive. Real Shell tests exercise disable while enlarged, disable with a cursor image still being drawn, repeated enable/disable, lock and unlock, and coexistence with another owner's visibility inhibitor.

The module adds no subprocess or clipboard access and only reads cursor theme files. It reads the cursor texture through `Shell.Screenshot.composite_to_stream` into an in-memory stream and keeps a single cursor image, replaced when the cursor changes and dropped by `disable()`. The theme and its SVG files are treated as untrusted: file names are limited to plain SVG names, the output size is forced with `!important` and checked, and one unreadable file is skipped without stopping the search.

The overlay is extension-only. The cropped or transformed Wayland cursor and mid-enlargement visibility limitations are listed in the module reference; this review does not establish native compositor or capture fidelity.

## Clipboard declaration

Aurora Shell intentionally accesses the clipboard in Clipboard History and Capture Tools. `metadata.json` describes both uses, states that data remains local, and records that Clipboard History has no default shortcut. This satisfies the guideline that clipboard access be declared.

Clipboard History reads and stores clipboard content locally so the user can browse and restore it. Capture Tools writes the requested screenshot or recognized text to the clipboard. History and images stay in the session runtime directory by default. Enabling Remember History Between Sessions selects a separate history in the user data directory. If Link Previews is enabled, copying an HTTPS URL makes a direct request to its site. Preview text stays in memory. A web search occurs only after an explicit user action and uses the configured provider.

`ClipboardMonitor` reads directly from the Mutter source announced by clipboard ownership changes after startup. It cancels in-flight reads and disconnects the selection signal on destruction. Each read has a 15-second deadline. When the persistence queue reaches its entry or byte budget, it keeps accepted selections in order and defers only the current source, without starting another payload read. It reads that source when capacity returns if the source still owns the selection. Restoration publishes a local memory source without capturing it again. If ownership changes while an image loads from disk, the monitor leaves the newer selection in place.

Capture under saturation is best effort. If an external app releases or replaces its offer before a slot opens, Clipboard History drops the deferred offer instead of reading from a stale source or treating a newer selection as the old one. When an application closes, Mutter may put a saved copy of its offer back, but it does not guarantee one for every offer. The monitor does not take such a copy for a new one. Clearing history drops deferred and queued captures, cancels their reads, and invalidates any image write already in progress.

Any new clipboard call requires all of the following evidence before acceptance:

- the use is declared accurately in packaged metadata;
- no clipboard shortcut ships with a default binding;
- sharing outside the machine requires explicit user action;
- the new call site and its data path are added to this baseline.

## Subprocess review

Capture Tools asks the local `tesseract` executable for its languages when the module starts, because the OCR button only appears when there are some, and passes it an image only after an OCR action. It uses `Gio.Subprocess.new()` with an argument vector, supports cancellation and forced termination, and does not package a binary or transmit the image. A companion service would add installation and lifecycle work without changing this local, user-triggered boundary, so the direct subprocess is an accepted exception.

The direct subprocess calls below use argument vectors and follow direct user actions:

- Aurora Menu runs user-configured commands only after they are selected. Leading `NAME=value` words apply to that child process only. After GLib splits quoted arguments, a leading `$HOME` or `$HOME/` in an assignment value refers to the user's home folder. For example, `OPENCODE_CONFIG_DIR="$HOME/.config/opencode-oak" openchamber` selects an OpenChamber configuration. Arguments following the executable are passed literally; there is no shell expansion or pipeline.
- Background Apps requests the application's quit action first and uses `flatpak kill <app-id>` only as the fallback for a user-selected Quit action.

The other items of Aurora Menu activate an installed `Shell.App` or open a URI, without a subprocess of their own.

If Link Previews is enabled, an image that a copied page offers is decoded by GdkPixbuf in a separate process, because a decoder that fails on remote data would take the Shell down. That process runs under `bwrap` and `prlimit` without network or access to files of the user, returns at most a fixed number of pixels, and is ended when the preview is cancelled.

Trash opens `trash://` in Nautilus. It creates a `Gio.AppInfo` from the executable of its desktop file after `GLib.shell_quote()` and passes the fixed Trash URI to `launch_uris()`. A reminder of Calendar Reminders opens its event in GNOME Calendar in the same way: it adds the date and the event ID, both quoted, to the command line of the installed application, which is where GNOME Calendar takes them from. No command text that a calendar or another application controls enters those strings unquoted.

Aurora Shell packages no executable binary and invokes no command through a shell. A new subprocess must document why a GNOME API cannot perform the job, how arguments are separated, who terminates it, and what user action starts it.

## Lifecycle findings

Every module has a `LifecycleScope`, `this.scope`, which its `disable()` disposes of. The scope records signal disconnections, timers and cleanup callbacks, disposes them in reverse order, and is idempotent. `ManagedTimeout`, `ManagedIdle` and `ManagedLater` bind replaceable sources to a scope. This indirection accounts for most `EGO-L-003` findings and for main-loop sources that Shexli does not report. Objects that live as long as a module take its scope as their first argument; objects that come and go, such as the dock of a monitor, own a scope and dispose of it in `destroy()`.

Actor-owning classes use their `destroy()` methods as the boundary. Fixed icons of the dock release their menu before `super.destroy()`; Trash and External Storage cancel their operations before that. The dock of a monitor also disposes of its scope when the Shell destroys its container at the end of the session, when nobody calls `destroy()`.

In External Display Brightness, `ExternalDisplays` and its D-Bus client belong to the module scope, which cancels calls in progress and destroys the displays. `CombinedBrightnessItem` owns a row for each display and destroys its own menu, because Quick Settings does not. `exportCalibrationTargets()` exports `/org/gnome/Shell/Extensions/AuroraShell/Brightness` on the session bus while the module is enabled and unexports it with the scope. The interface is read-only: `GetTargets` lists the detected displays and `Changed` tells the preferences to list them again. The preferences save profiles to the extension's GSettings key; the Shell validates every entry when it reads it, and applying a profile never writes brightness.

The combined slider does not alter GNOME's manager collections or replace its backlight operations. Its rows write the `value` of the existing scales, preserving GNOME's automatic-brightness and dimming path. GNOME's item shows itself again in its handler of the manager's `changed`; that handler is older than the one of the combined item, which can therefore hide it. The master moves every display by the same difference, because a ratio captured before reaching zero left the built-in display below 100% when the master returned to 100%.

A new detection cancels the calls of the last one and suspends every display until its own reading, so that no change reaches a display that was renumbered. A changed range discards pending writes without pretending to cancel hardware commands already dispatched. The targeted Shell test holds read, write and detection replies to exercise these races, including identical-EDID renumbering. Tests use fake displays; no hardware range is automatically approved by these results.

A future lifecycle finding is accepted only when the concrete owner can be named and a disable or destroy path demonstrably releases it. “LifecycleScope is used elsewhere” is not evidence.

## D-Bus service activation

External Display Brightness talks to the third-party `com.ddcutil.DdcutilService` on the session bus and runs no subprocess. Only the first display listing after `enable()` may start the service through D-Bus activation; every later call uses `NO_AUTO_START`, so a service that is stopped or keeps crashing is not respawned by refreshes or slider moves. Losing the service removes the sliders without calling it, and the module logs its absence once.

## Package policy

The production ZIP is the only artifact submitted to extensions.gnome.org. It targets only the Shell versions in `metadata.json`, includes the schema XML, `LICENSE`, and `CREDITS.md`, and excludes developer tooling. The separately named development ZIP exists for DevTool tests and contributor sessions.

The `url` of `metadata.json` is the website of the extension, which the Extensions app and the preferences open. The guidelines recommend a repository there, so that users can report problems: the website links to it, and the About page of the preferences to its issues as well.

The DevTool preferences migration was checked on 2026-11-19. The production ZIP contains no DevTool service, preferences page, or DevTool stylesheet. Shexli reported the same six baseline findings above, including the GNOME 51 version-ceiling error; none point to the migrated preferences code.

## Frosted Glass

Frosted Glass is off by default. Once it is on, the top bar and the dock have glass, while menus, notifications and on-screen displays, Alt+Tab, the overview, and the blur of windows have switches of their own that are off by default. High Contrast and the zoom of the whole screen make every surface opaque. Power Saver leaves only the tint, stronger where there is text, without copying the screen. None of them changes a setting.

`Material` belongs to the scope of the module that uses it, Frosted Glass or the dock, and follows the settings, `Gio.PowerProfileMonitor` and `St.Settings`. It holds one `MaterialBackdrop` for each surface, an actor that takes no input and sits right below the surface as its sibling. It destroys them with the scope, or with the surface if that comes first. Nothing is reparented and no prototype is patched.

While mapped, a backdrop owns a `MaterialCaptureRequest` and a `MaterialSources`, whose signals it drops when it is unmapped. The next garbage collection, some seconds later, frees its copies of the screen. A copy is allowed only in a frame that repaints the whole region, which the request asks for and then grants once.

`MaterialSources` watches what is behind the glass: windows, wallpapers, the overview, the surfaces of the Shell that were open first, such as the previous menu, and the notifications, which the Shell shows below an open menu. A window does not tell which of its parts changed, so the request compares its region with the area that the next frame repaints. It copies nothing if they are apart, and asks for one more frame if they overlap. Mutter also repaints there what it changed one or two frames before, so this can cause a copy too many but never miss one.

The module watches the children of the Shell's `uiGroup` and of the bin of its banners to find the surfaces that come and go, and the children of each switcher while it is open. `disable()` drops these handlers.

The overview hides the desktop, so its glass has nothing to copy. `OverviewBlur` adds a `BackgroundManager` of the Shell for each monitor at the bottom of `overviewGroup`, blurred with `Shell.BlurEffect` like the lock screen, and removes them with the scope or when the glass goes away.

For windows, the module only changes the parameters of the blur that Mutter draws for clients of `ext-background-effect-v1`, and gives the previous ones back when it is disabled.

Re-run `just shexli` after any change to runtime code, metadata, schemas, package contents, clipboard/subprocess behavior, or ownership. Preserve the complete command output as location-level evidence; update this summary with the date, totals, every rule, affected owners, and evidence for each classification.

Calibration moved from a Shell modal to preferences at the user's request. The targeted Shell test now launches a real GTK/libadwaita preferences window that reads targets and applies limits over D-Bus, verifies that invalid ranges cannot be applied and that applying writes no brightness. The user later removed the endpoint-verification switch; the Shell still validates every range. The preferences process does not provide Shell's `String.prototype.format`; that defect was caught by this test and fixed.

Calibration profiles became persistent at the user's request. They are stored in the extension's own `external-brightness-calibrations` GSettings key as `<sha256 of model>:<mode>:<min>:<max>:<reported max>`, where the model is the EDID manufacturer, product code and model name; no EDID, serial or model name is stored. The EDID itself also holds each unit's serial number, so it would give every unit its own profile; every monitor of one model shares one profile by design; this replaces the earlier session-only binding whose purpose was to keep a profile from following a renumbered twin. A stored range applies only while the monitor reports the maximum it was calibrated against, and malformed entries are ignored rather than trusted. The targeted Shell test covers restoration after a re-listing, a shared profile across renumbered twins, persistence across disabling and re-enabling the module, and **Use Reported Range** removing a stored pause.
