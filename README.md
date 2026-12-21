# BendArrt

BendArrt changes pictures, SVG files and DXF files into drawings for the BendArr.
The BendArr is a polargraph that uses a fork of Klipper.
The app runs in the browser on a PC. It sends the completed drawing to the BendArr through the network.
The user interface is available in English and German.

Current version: 1.0.0

![The BendArr on a wall. It draws a cartoon man with a Christmas hat.](docs/images/machine.jpg)

## Demo

Click a picture to play the video.

| Teaser | Time-lapse of a color drawing | Live progress in Mainsail |
|---|---|---|
| [![Video: the machine draws](docs/images/video-teaser.jpg)](https://photos.app.goo.gl/NUXufekdrvziJG9o9) | [![Video: time-lapse of a color drawing](docs/images/video-timelapse.jpg)](https://photos.app.goo.gl/zFBhGa5ba5vvDR4n6) | [![Video: Mainsail shows the live progress](docs/images/video-mainsail.jpg)](https://photos.app.goo.gl/KeGymtc9MzKfx7wv9) |

## The BendArr project

[Makelangelo](https://www.makelangelo.com/) inspired the design of the BendArr.
The project has three repositories:

| Repository | Function | Location |
|---|---|---|
| [BendArrt](https://github.com/captFuture/BendArrt) (this repository) | Makes the drawings for the machine. Contains the print files for the hardware. | PC |
| [bendarr_mainsail](https://github.com/captFuture/bendarr_mainsail/tree/plotter), branch `plotter` | Controls the machine and shows the plotter G-code. | Pi |
| [bendarr_klipper](https://github.com/captFuture/bendarr_klipper) | Moves the machine. This Klipper fork adds the polargraph kinematics. | Pi |

To install the machine software, read the
[polardrawing guide](https://github.com/captFuture/bendarr_klipper/blob/master/polardrawing/README.md) in `bendarr_klipper`.

## Hardware

| Pen holder with servo | Motor and belt | Drawing with one pen |
|---|---|---|
| ![Pen holder with servo, pen and belts](docs/images/gondola.jpg) | ![Stepper motor and belt at the end of the wall part](docs/images/motor.jpg) | ![Pen holder in front of a black drawing](docs/images/drawing.jpg) |

The folder [BendArrHardware](BendArrHardware) contains the print files for version 1 of the machine:

| File | Content |
|---|---|
| [BendArr - V1.3mf](<BendArrHardware/BendArr - V1.3mf>) | All printed parts on six plates, for Bambu Studio |

The project uses these settings:

- Bambu Lab P1S with a 0.4 mm nozzle
- PLA, 0.2 mm layers
- Textured PEI plate
- Painted supports

Open the file in Bambu Studio, select your printer and filament, and slice the plates.

A bill of materials (BOM) with the other parts will follow.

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

### Pen selection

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

A warning shows if a text goes over the edge of the paper.
You can also make a drawing with text only, without a picture.

### Save a project

Click "Save project" to save all of the work in one file with the extension `.bendarr`.
To continue later, open the file with "Open file".

The project does not keep the language and the address of the machine.
Texts stay in the browser when you open a different picture.

### Preview

The right side of the app shows a preview of the drawing on the paper.

- **Drawing:** Shows the lines that the machine draws.
- **Source:** Shows the picture. With "Colors of the picture", it shows the area of each pen.
- **−, + and Fit:** Zoom out, zoom in, or show all of the paper.
- **Hide and Show:** These buttons in the pen list remove a pen from the preview or show it again.
  The saved files always contain all pens.

The panel shows the approximate drawing time, the line length, the number of lines, the pen lifts and the pen changes.

### Save files

| Button | Result |
|---|---|
| Save G-code | One G-code file with all pens. |
| Per pen | One G-code file for each pen. In Chrome and Edge, you select a folder. Other browsers download the files one by one. |
| SVG | The lines of the drawing as an SVG file. |
| PNG | A picture of the drawing with 6 pixels for each mm. |
| Video | A video of the drawing. See [Save a video](#save-a-video). |
| Save project | All of the work in one `.bendarr` file. See [Save a project](#save-a-project). |

"Save G-code" and "Per pen" are available only if the drawing fits on the machine.

### Save a video

The video shows how the machine draws the picture: line by line, pen by pen, in the order of the G-code.
Use it to show a drawing before the machine draws it.

1. Click "Video".
2. Enter the time of the drawing in seconds (5 to 600, the default is 20).
3. Click "Record video".

The recording runs in real time. Keep the tab open and visible until the end.
At the end, the finished drawing stays visible for 1.5 seconds and the browser saves the file.
Click "Stop recording" or "Close" to stop.

The longer side of the video has 1280 pixels and the video has 30 frames per second.
The browser selects the format: MP4 if possible, otherwise WebM.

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
| `npm test` | Runs the tests. |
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

## License

GPL-3.0. The drawing styles come from
[HexaBotArt](https://github.com/captFuture/HexaBotArt) and
[Drawbot_image_to_gcode_v2](https://github.com/Scott-Cooper/Drawbot_image_to_gcode_v2).
The fonts in `src/fonts/` have their own licenses. See [src/fonts/README.md](src/fonts/README.md).
