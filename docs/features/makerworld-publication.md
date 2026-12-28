# MakerWorld publication indicator

Development candidate based on the 3db 1.1.1 branch.

Save an optional HTTPS MakerWorld URL under project metadata. An **MW** badge appears on its Dashboard and library card. Open the project and choose **Auf MakerWorld öffnen** to follow the saved link.

The badge is based on the manually saved URL; it is not an API-based verification. Existing metadata, source URLs, variants and files are preserved. An additive SQLite migration introduces `project_details.makerworld_url` with an empty default. Saving writes the URL to both SQLite and the project manifest. A neutral badge is used instead of official MakerWorld brand artwork.

Acceptance pending: Windows CI build and Rust tests, safe upgrade of existing library copy, restart/persistence test, invalid-URL rejection, dashboard visibility, and regression tests for previews and backups. No release without testing.
