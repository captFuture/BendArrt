# BendArrt

BendArrt changes pictures, SVG files and DXF files into drawings for the BendArr.
The BendArr is a polargraph that uses a fork of Klipper.
The app runs fully in the browser. It replaces HexaBotArt, which needs Processing.

The app is for use on a PC. It sends the completed drawing to the BendArr through the network.
A PC calculates the drawings much faster than a Raspberry Pi.

The user interface is available in English and German. English is the default.
Click "EN" or "DE" at the top of the panel to change the language.

## The BendArr project

[Makelangelo](https://www.makelangelo.com/) inspired the design of the BendArr.
The project has three repositories:

| Repository | Function | Location |
|---|---|---|
| [BendArrt](https://github.com/captFuture/BendArrt) (this repository) | Makes the drawings for the machine. | PC |
| [bendarr_mainsail](https://github.com/captFuture/bendarr_mainsail/tree/plotter), branch `plotter` | Controls the machine and shows the plotter G-code. | Pi |
| [bendarr_klipper](https://github.com/captFuture/bendarr_klipper) | Moves the machine. This Klipper fork adds the polargraph kinematics. | Pi |

A drawing goes through these steps:

1. BendArrt changes a picture into G-code and sends it to the Pi.
2. Klipper reads the G-code and moves the pen.
3. Mainsail shows the drawing and its progress.

To install the machine software, read the
[polardrawing guide](https://github.com/captFuture/bendarr_klipper/blob/master/polardrawing/README.md) in `bendarr_klipper`.

## Use the app on a PC

Install Node.js first. Then open a terminal in the project folder and install the packages:

```
npm install
```

Start the app:

```
npm run dev
```

Open the address that the terminal shows. The default address is `http://localhost:5173`.

### Make a drawing

1. Click "Open file" and select a picture, an SVG file, a DXF file or a project (`.bendarr`).
2. Select the paper, the style and the pens.
3. Click "Save G-code" to save the file, or send the drawing to the BendArr.

The app keeps your settings in the browser. Click "Reset to defaults" at the end of the panel to delete them.
The language and the address of the machine stay.

### Add text

Click "Add text" in the "Text" section. You can add more than one text.
Each text has these settings:

- **Text:** Press Enter to start a new line.
- **Font:** Eight single-stroke fonts. The pen draws each line one time.
- **Pen:** One of the pens in the pen list.
- **Letter height:** Height of the capital letters in mm.
- **Alignment and line spacing:** For texts with more than one line.
- **Position:** Drag the text in the drawing, or type the position of its center.
- **Keep the picture away from the text:** The picture stops around each text line. "Free space" sets the distance.

The fonts have no umlauts and accents. The app adds them to the letters.
A warning shows if a text goes over the edge of the paper.
You can also make a drawing with text only, without a picture.

### Save a project

Click "Save project" to save all of the work in one file with the extension `.bendarr`.
To continue later, open the file with "Open file".

A project file is JSON. It contains these parts:

| Key | Content |
|---|---|
| `format`, `version` | `"bendarr-project"` and `1` |
| `settings` | Paper, picture, style, pens and speeds |
| `rotation` | Quarter turns of the picture (0 to 3) |
| `texts` | The texts with their settings |
| `source` | The opened file: name, type and content in Base64. `null` for text only. |

The project does not keep the language and the address of the machine.
Texts stay in the browser when you open a different picture.

### Send a drawing to the BendArr

The PC and the BendArr must be in the same network.

1. Click "Send to BendArr …".
2. Enter the address of the machine. Use the same address as for Mainsail. The default port is 7125.
3. Click "Upload only" to upload the file only.
4. Click "Upload and draw" to upload the file and start the machine.

**Warning:** The machine moves immediately after you click "Upload and draw".

To set a default address, add this line to `.env.local`:

```
VITE_BENDARR=192.168.x.y
```

### Commands

| Command | Result |
|---|---|
| `npm run dev` | Starts the app. |
| `npm test` | Runs the tests. One test compares the G-code format with HexaBotArt. |
| `npm run build` | Writes static files for a web server to `dist/`. |

## Optional: install the app on the Pi

This step is not necessary. It is for the Pi that runs [bendarr_klipper](https://github.com/captFuture/bendarr_klipper) and [bendarr_mainsail](https://github.com/captFuture/bendarr_mainsail/tree/plotter).
Then you can open the app from each device in the network, without Node.js and without an address.

The Pi only supplies the page. The device that shows the page does the calculations.
Thus, open the page on a PC. A browser on the Pi itself is slow.

```
npm run deploy -- user@address
```

This command does these steps:

1. It builds the app.
2. It copies the app to `~/bendarrt` through SSH.
3. It adds an nginx site on port 8090 (`pi/nginx.conf`).

Open `http://address:8090` after the installation.
The command does not change Mainsail, Klipper or Moonraker. Use the same command to install an update.

To remove the app from the Pi:

1. Delete `/etc/nginx/sites-enabled/bendarrt` and `~/bendarrt`.
2. Run `sudo systemctl reload nginx`.

## Structure

`src/core/` contains the calculations. These files do not use browser functions.

| File | Function |
|---|---|
| `squiggle.ts` | Styles "Original" and "Squares" (from `PFM_original.pde` and `PFM_squares.pde`) |
| `spiral.ts` | Style "Spiral" (from `PFM_spiral.pde`) |
| `i18n.ts` | English and German texts |
| `image.ts` | Grayscale, contrast and sharpness |
| `drawing.ts` | Lines and pen selection |
| `colors.ts` | Finds pens for the picture colors and divides the picture into areas |
| `pens.ts` | STABILO Pen 68 colors and pen sets |
| `svgPath.ts` | Changes SVG paths into lines |
| `dxf.ts` | Reads DXF files and flips the Y axis |
| `vector.ts` | Fits vector files to the paper and hatches areas |
| `optimize.ts` | Sorts the lines of each pen to decrease travel and pen lifts |
| `gcode.ts` | Klipper output and time estimate |
| `svgExport.ts` | SVG output with one layer for each pen |
| `text.ts` | Reads single-stroke fonts, sets text and removes the picture behind it |
| `project.ts` | Reads and writes project files (`.bendarr`) |

`src/` contains the app.

| File | Function |
|---|---|
| `main.ts` | User interface |
| `view.ts` | Preview |
| `worker.ts` | Calculates the drawing in the background |
| `svgImport.ts` | Reads SVG files and removes scripts |
| `moonraker.ts` | Connection to the BendArr |
| `fonts.ts` | List of fonts. The browser loads a font when a text uses it. |
| `fonts/` | The font files and their licenses |

## Pen selection

For pictures, set "Pens by" to one of these values:

- **Brightness of the picture:** Dark areas get dark pens and dense lines.
- **Colors of the picture:** Each area gets the pen with the most similar color.

With "Colors of the picture", the app does these steps:

1. It finds the STABILO pens that show the picture best. "Number of colors" sets the quantity (1 to 12, the default is 6).
2. It gives each area of the picture to one pen. Click "Source" to see the result.
3. It draws each area with its pen. Light areas get fewer lines.

You can select a different pen in the list. Then the app calculates the drawing again.
Click "Find matching pens" to go back to the automatic selection.
Use the style "Original" or "Squares" for this. "Spiral" causes many pen lifts.

You can use 1 to 12 pens. Click "Add pen" to add a color between two pens in the list.

For SVG and DXF files, each line gets the pen with the most similar color.

## Coordinates

- All dimensions are in millimeters.
- The origin is the center of the paper. The Y axis points down.
- `START_PRINT` sets the origin to the center of the drawing area (650 × 950 mm).
- The machine starts with the lightest pen (highest number). It ends with the darkest pen (0).

## License

GPL-3.0. The drawing styles come from
[HexaBotArt](https://github.com/captFuture/HexaBotArt) and
[Drawbot_image_to_gcode_v2](https://github.com/Scott-Cooper/Drawbot_image_to_gcode_v2).
The fonts in `src/fonts/` have their own licenses. See [src/fonts/README.md](src/fonts/README.md).
