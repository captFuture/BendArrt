# BendArrt

Macht aus Bildern, SVG- und DXF-Dateien Zeichnungen für den BendArr (Polargraph mit Klipper, `makelangelo_klipper`).
Läuft komplett im Browser, Nachfolger von HexaBotArt (Processing).

## Starten

```
npm install
npm run dev
```

Dann die angezeigte Adresse öffnen. `npm run build` erzeugt in `dist/` fertige statische Dateien
für einen beliebigen Webserver (ein Doppelklick auf `index.html` reicht nicht).
`npm test` prüft unter anderem, dass das GCODE-Format dem von HexaBotArt entspricht.

## Zum BendArr

„An BendArr …“ lädt die Zeichnung über Moonraker hoch und startet sie auf Wunsch. Die Adresse wird
im Fenster eingetragen (wie bei Mainsail, Port 7125 ist voreingestellt). In `.env.local` setzt
`VITE_BENDARR=192.168.x.y` den Startwert für die eigene Entwicklung.

Die App kann auch auf dem Pi neben Mainsail laufen, dann ist keine Adresse nötig:

```
npm run deploy -- benutzer@adresse
```

Das baut die App, kopiert sie per SSH nach `~/bendarrt` und richtet beim ersten Mal nginx auf
Port 8090 ein (`pi/nginx.conf`). Mainsail, Klipper und Moonraker bleiben unverändert. Derselbe
Befehl spielt später neue Versionen ein. Entfernen: `/etc/nginx/sites-enabled/bendarrt` und
`~/bendarrt` löschen, dann `sudo systemctl reload nginx`.

## Aufbau

- `src/core/` Rechenkern ohne Browser-Abhängigkeiten
  - `squiggle.ts` Zeichenstile „Original“ und „Quadrate“ (aus `PFM_original.pde`, `PFM_squares.pde`)
  - `spiral.ts` Zeichenstil „Spirale“ (aus `PFM_spiral.pde`)
  - `svgPath.ts` SVG-Pfade in Linien, `dxf.ts` DXF-Import (Y wird gespiegelt, HexaBotArt tat das nicht)
  - `vector.ts` Vektorgrafik einpassen und Flächen schraffieren
  - `svgExport.ts` SVG mit einer Ebene pro Stift
  - `gcode.ts` Klipper-Ausgabe und Zeitschätzung
  - `pens.ts` STABILO-Pen-68-Farben und Farbsets
  - `drawing.ts` Linien und Verteilung auf die Stifte: nach der Helligkeit im Bild
    (Original, Quadrate, Spirale) oder nach der ähnlichsten Farbe (SVG, DXF)
  - `image.ts` Graustufen, Kontrast, Schärfen
  - `optimize.ts` Reihenfolge der Linien pro Stift: kurze Leerfahrten, wenig Stiftheben
- `src/moonraker.ts` Verbindung zum BendArr
- `src/worker.ts` Berechnung im Hintergrund, `src/svgImport.ts` SVG lesen (Skripte werden entfernt)
- `src/view.ts` Vorschau, `src/main.ts` Oberfläche

## Koordinaten

mm, Ursprung in der Papiermitte, Y nach unten. `START_PRINT` legt den Ursprung in die Mitte der
Zeichenfläche (650 × 950 mm). Gezeichnet wird vom hellsten (höchste Nummer) zum dunkelsten Stift (0).

## Lizenz

GPL-3.0. Der Zeichenstil stammt aus HexaBotArt und
[Drawbot_image_to_gcode_v2](https://github.com/Scott-Cooper/Drawbot_image_to_gcode_v2).
