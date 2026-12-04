# Projektbibliothek im Alltag

Ein Projekt öffnet im Reiter **Dateien**. Wähle eine Datei in der Liste, um
Vorschau, 3MF-Druckinfos, Bambu Studio und die Dateihistorie zu erreichen.
Die Dateiliste zeigt Kacheln mit kleinen Vorschaubildern für 3MF, STL, OBJ
und unterstützte Rasterbilder. 3MF erscheint in Türkis, STL in Blau und OBJ
in Violett. Weitere Formate erhalten ein Dateisymbol und ihr Formatkürzel.
3db lädt sichtbare Kacheln nacheinander und hält erzeugte Bilder für die
laufende Sitzung im Speicher. Die Modelldateien bleiben unverändert.
In den **Dateioptionen** kannst du ein Modell als Kachelvorschau verwenden
oder einer Variante zuweisen. Status, Tags und offene Pflichtpunkte stehen
im Projektkopf. Die weiteren Reiter sind **Varianten & Drucke**, **Versionen**
und **Details**. Unter **Einstellungen → Darstellung** steht das bisherige
Kachellayout als Alternative zur Verfügung.

- **Dateien suchen.** In der Projektbibliothek sucht das Suchfeld nach
  Projektnamen, Tags und Dateipfaden. Dateitreffer nennen Projekt und Datei.
  Ein Klick führt zur markierten Datei im Projekt. Die Suche liest Dateinamen
  und Erweiterungen. Externe Änderungen lassen sich über **Dateisuche
  aktualisieren** übernehmen.
- **Filter speichern.** Eine Filteransicht merkt sich Suchtext, Status,
  Kategorie, Vollständigkeit, Dateityp, Zeitraum und die Archivoption.
  Eigene Ansichten werden lokal für dieses App-Profil gespeichert. Die drei
  vordefinierten Ansichten bleiben unabhängig davon verfügbar.
- **Versionen vergleichen.** In der Versionsverwaltung zwei gespeicherte
  Stände auswählen. Der Vergleich ordnet Dateien anhand des relativen Pfads
  und der SHA-256-Prüfsumme als neu, geändert oder entfernt ein.
- **Druckhistorie.** Im Bereich Projektvarianten stehen Material, Profil,
  Ergebnis und Notizen pro Druck zur Verfügung. 3db speichert den zum
  Eintrag gehörenden Variantennamen für die spätere Zuordnung.
- **Sicherung erstellen.** Unter **Einstellungen → Projektbibliothek**
  einen leeren Ordner außerhalb bestehender Bibliotheken auswählen. 3db
  kopiert die Dateien und erstellt eine SQLite-Kopie. Eine Prüfsumme über
  Datei- und Ordnerbestand sowie Datenbank ermöglicht die spätere Prüfung.
  **Testweise wiederherstellen** erzeugt eine getrennte Bibliothek im leeren
  Zielordner. Die aktuelle Bibliothek bleibt aktiv. Die Sicherung ist ein
  Ordner und benötigt ausreichend Platz für eine vollständige Kopie.
- **In Bambu Studio öffnen.** Neben 3MF-, STL-, OBJ- und STEP-Dateien steht
  die Schaltfläche **In Bambu Studio öffnen**. Beim ersten Start die
  vorhandene `bambu-studio.exe` wählen. Der Pfad lässt sich unter
  **Einstellungen → Projektbibliothek → Bambu Studio** ändern.
