# STL / 3MF model preview

## Project covers and storage

The project card prefers 3MF, then STL, then OBJ. If a candidate cannot be
displayed, the next file is tried. OBJ previews use mesh geometry and assume
millimetres. Materials and textures are excluded. Polygon faces are triangulated
as a fan, so complex concave polygons should be triangulated before export.

Use **Einstellungen → Vorschaubilder → Vorschauen vorrendern** to save PNG
covers under `.3db/previews` in the active project library. Stored covers are
shown when the card appears and interactive rotation still loads the model on
hover. Run the batch again after changing a model to refresh the image. Preview
images are stored outside the managed project files and their version history.

The **Projektdateien** panel can select a specific **Vorschaudatei für die
Projektkachel** or fall back to the automatic 3MF → STL → OBJ order. A manual
selection is saved with the library and is used for both the standstill image
and interactive rotation. If the file is missing, choose a replacement or
return to automatic selection. **Vorschau aktualisieren** renders only the
current project. The settings tabs are **Darstellung**, **Vorschaubilder**,
**Projektbibliothek** and **Diagnose**.

Use **Einstellungen → Projektablage → Bibliotheksordner wählen** to choose an
empty directory or an existing library. The choice takes effect after restart.
To take the current library with you, choose **Bestehende Bibliothek umziehen**
and select an empty directory. Close other 3db windows and applications editing
the files before starting. 3db copies the library, checks the SQLite snapshot
and file hashes, then switches to the destination on restart. The previous
folder remains available as a backup. Allow space for a full copy on the target
drive and write access to the parent of the selected directory.

The Windows NSIS installer has a
separate destination directory page for selecting the program drive.

## Scope and repository analysis

The base for this feature is main commit a1cb3fc1d4ef7979b8edbcec4e6c988799b45c9a.
The existing application has a React/TypeScript interface in src/main.tsx and
a Tauri 2/Rust backend in src-tauri/src/lib.rs. File lists already identify
project-relative paths and extensions. The existing inspect_3mf command reads
slicer metadata rather than model geometry. There was no interactive geometry
viewer or frontend test script.

The new viewer is lazy-loaded from the existing project file panel. It uses
React and native WebGL, with the existing Rust zip dependency for 3MF transport.
No new npm or Cargo dependencies, schema migrations, or library formats are
introduced. Version numbers, release files, tags, and installer configuration
remain unchanged.

## Usage

Open a project's **Projektdateien** panel, expand the file list, and choose
**3D-Vorschau** beside an STL or 3MF file. Only one preview is active at a time.

| Action | Mouse | Keyboard (focus the canvas) |
| --- | --- | --- |
| Rotate | Drag with left button | Arrow keys |
| Zoom | Mouse wheel or +/- buttons | + / - |
| Pan | Right/middle drag or Shift + left drag | Shift + arrows |
| Center and fit | Zentrieren / Ansicht zurücksetzen | Home / Pos1 |
| Read changed file again | Modell neu laden | Focus and activate button |

The initial camera fits the entire transformed build and uses Z as the up axis.
X x Y x Z dimensions describe the complete axis-aligned bounding box, in mm,
independently of the current camera angle. Display precision is up to 0.001 mm;
these are mesh bounds, not a measurement of manufacturing accuracy.

STL has no unit metadata, so its coordinates are interpreted as millimetres and
the viewer displays that assumption. Both ASCII and binary STL are supported,
including binary files whose header begins with "solid".

3MF assembly uses the OPC root relationship, build items, nested components,
component and build transforms, reused instances, and production-extension
references to other .model files within the same archive. The standard micron,
millimetre, centimetre, inch, foot, and metre units are converted to mm, including
references between documents with different units. Only instantiated, printable
build objects contribute to the bounds. Unused resource objects do not appear.
If OPC relationships are absent, only the conventional 3D/3dmodel.model fallback
is used.

## Data compatibility and isolation

read_model_preview resolves the project ID with a read-only SQLite connection.
It deliberately bypasses database() and setup_root(), so the preview command
does not run migrations, create folders, update project.json, create revisions,
or store thumbnails. Existing import, versioning, scanning and recovery logic
is unchanged. The rest of the application retains its existing behavior.

The backend validates the project slug and canonical project/file containment.
It rejects absolute paths, traversal, backslashes, Windows prefixes and alternate
data streams. ZIP contents are read into memory and never extracted to disk.
External URI requests and XML DTD/entity declarations are not used.
The frontend cancels obsolete request results on close, project/file changes
and reload, and disposes GL buffers, shaders, programs, animation requests,
event listeners and resize observers on teardown. Geometry is centered before
Float32 conversion to retain detail in meshes far from the origin.

Development and tests in this task used source files and synthetic temporary
fixtures. The desktop app was built but not launched against a user library.
No existing user library or stable release was modified.

## Limits

- Maximum input file: 24 MiB. Maximum expanded model XML: 32 MiB total.
- Maximum 4,096 ZIP entries and 128 selected XML documents, including .rels.
- ZIP64 archives with a saturated legacy entry count are rejected. Duplicate
  archive entry names are rejected rather than silently selecting one.
- Maximum 300,000 rendered triangles after expanding instances, 10,000 object
  visits and 65 levels of component traversal. Oversized files fail with an
  error rather than showing a partial build. Model coordinates must be finite
  and within +/- 1,000,000,000 mm.
- 3MF is a geometry preview: no slicer settings, material/filament colors,
  textures, painted surfaces, support generation, or plate-selection semantics.
  Printable objects across the build are shown together. G-code-only 3MF
  packages have no supported preview. Required extensions other than the
  production extension fail explicitly.
- Model XML must be UTF-8. Missing objects, cycles, malformed XML and invalid
  triangle indices fail visibly. This is not a full 3MF conformance validator
  or a mesh-repair tool.
- WebGL/WebView2 and an available graphics context are required. Context loss
  is reported; a reload can retry. No software rendering fallback is included.
  Mouse and keyboard controls are implemented; touch pinch/pan is not.
- Parsing is bounded but runs on the UI thread after transport. Large accepted
  models can cause a short pause and IPC serializes STL bytes as a number array.
  Background workers and binary streaming are possible future improvements.

## Automated checks and results (2026-12-02)

Use Node 22.18 or newer (Node 24 LTS recommended) for the built-in TypeScript
stripping used by node --test. Production build dependencies are unchanged.

| Check | Result in this environment |
| --- | --- |
| npm ci --offline (copied local npm cache) | Passed; 74 packages installed |
| npm test | 12 passed |
| npm run build | TypeScript and Vite production build passed |
| cargo test --manifest-path src-tauri/Cargo.toml --locked --offline | 18 passed, 1 intentionally ignored |
| npm run tauri -- build --debug --no-bundle -- --offline --locked | Windows x64 debug application built; no installer |
| git diff --check | Passed |
| Browser DOM/XML and WebGL suite | Added; execution blocked here, still requires review |
| Desktop IPC / visual end-to-end test | Not run; requires an isolated disposable library |

Node tests cover ASCII/binary STL, malformed/truncated/nonfinite geometry,
geometry limits, negative/far-offset coordinates, bounds and centering, transform
composition, all supported unit scales, and local OPC part paths. Additional
3MF graph tests use an injected DOM-shaped fixture reader to test multipart
assembly, nested and repeated instances, production references, mixed units,
root relationships, missing parts, cycles, indices and unknown required
extensions. These graph tests do not claim to test the browser XML parser.

Rust tests cover bounded read-only file transport, confinement/path rejection,
unsupported extensions, oversized files, malformed archives, model-document
selection, unsafe ZIP paths and duplicate entries. Existing migration/import/
recovery safety tests remain passing. The pre-existing real-copy audit test
remains ignored because it requires a deliberately restored isolated copy.

The browser suite in tests/modelGeometry.browser.html performs automatic
assertions using real DOMParser and WebGL, including pixel output, controls and
renderer disposal/remount. Run npm run dev, then visit:

http://127.0.0.1:1420/tests/modelGeometry.browser.html

It reports ALL PASSED or individual failures in the page. Local socket access
was denied by this execution environment; the available browser also refused
the standalone file URL under its security policy. No browser/rendering pass
is claimed. No security settings were changed.

Before approving the draft PR, run that suite in a normal desktop environment,
then verify the integrated controls, project switching, error/reload/close,
and existing project data using a disposable isolated library. Do not start a
development build with a production library just to perform the visual check.

## Build notes

Direct git/npm network access could not resolve external hosts, so the pinned
GitHub source was fetched through the connected GitHub API and dependencies
were restored from the existing local cache. Rust used cached crates offline.
Initial test fixture failures were corrected; the final counts above describe
the passing runs. Cargo warned that hard links in its incremental cache were
unavailable and used copies; this did not prevent the build.

The Vite watcher now ignores src-tauri so Rust test executables cannot cause
EBUSY watch failures during simultaneous development and backend testing.
No release installer was built, installed, uploaded or published.
