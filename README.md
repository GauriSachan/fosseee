# Arduino Circuit Builder (Wokwi Elements)

This is a simple **web-based interface** to visually create a small Arduino experiment using **Wokwi elements**:

- Palette (left): **Arduino Uno**, **LED**, **Push Button** (drag to canvas)
- Canvas (center): place/move/delete components
- Toolbar: switch **Components** / **Code** view (code view keeps the circuit visible)
- Canvas buttons: **Start** / **Stop** a simple simulation

## How the demo “wires” things (auto-wiring)

- **LED** → D13, GND  
- **Button** → D2, GND (Arduino uses `INPUT_PULLUP`)

The generated Arduino code matches that wiring.

## Run it

### Option A (recommended): tiny local server

From this folder:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

### Option B: open `index.html`

You can also double-click `index.html`, but some browsers block ES module loading from `file://` URLs.

## Files

- `index.html` – layout (palette, canvas, code panel)
- `styles.css` – simple styling
- `app.js` – drag/drop, code generation, Start/Stop simulation

