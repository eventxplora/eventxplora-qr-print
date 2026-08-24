# 🖨️ Scanlife / Xprinter XP-Q600 Thermal Print Studio

A Next.js web application for printing receipt and label content from XML/XPML to the **Scanlife / Xprinter XP-Q600** (3-inch / 80mm portable thermal printer with USB + Bluetooth, ESC/POS compatible).

Supports **Web Bluetooth (BLE)**, **Web Serial (USB / Bluetooth COM)**, **WebUSB**, and a **local Node.js serial bridge**, custom XML schemas, and dedicated **50mm × 50mm label printing**.

---

## 🚀 Quick Start

### 1. Install & Launch
```bash
npm install
npm run dev
```
Open your browser at **[http://localhost:3000](http://localhost:3000)**.

> [!IMPORTANT]
> Web Bluetooth requires a secure context (`http://localhost` or `https://`).

### Pages
- **`/`** — quick BLE-only XPML/TSPL paste-and-print form.
- **`/qrprinting`** — the full Studio: 4-path printer connection, XML/XPML template editor, live label preview, and a hex/ESC-POS command inspector.
- **`/custom-print`** — event-badge label printer with auto name-shortening, live canvas preview, and a generated vCard-QR TSPL label.

---

## 🏷️ 50mm × 50mm Label Mode

The XP-Q600 supports die-cut gap labels and continuous thermal rolls. On `/qrprinting`:

1. In the **Print Settings** panel:
   - **Media Type**: Set to `Label (Die-cut Gap Media)`.
   - **Label Size Preset**: Select `50mm × 50mm (Square Label - 400×400 dots)`.
   - **Cut / Feed Action**: Set to `Form Feed to Gap Only (Label Default)`.
2. Click the quick template chip: **`🏷 50×50mm Label`**.
3. The live preview automatically resizes to match the physical 50mm × 50mm proportions and renders your QR code, text, and item layout.

---

## 📡 Architecture: 4 Connection Paths

`/qrprinting` exposes four independent transports (`lib/printer/connection.ts`), selectable via tabs:

### PATH A — Web Bluetooth (BLE)
1. Turn on the printer and ensure Bluetooth is active.
2. Open the app in **Google Chrome** or **Microsoft Edge**.
3. Click **Scan for Bluetooth Printer** and select your printer in the pairing popup.
4. The app auto-detects GATT services/characteristics across a broad list of known thermal-printer UUIDs (Xprinter, HM-10, ISSC, Nordic UART, 4BARCODE/OFFNOVA, and more) and picks a writable characteristic automatically.
5. Data is transmitted in chunked writes (size/delay configurable) via `writeValueWithoutResponse` (fallback `writeValue`).

### PATH B — Direct Web Serial (USB / Bluetooth COM)
Uses the browser's native Web Serial API — pair the printer in Windows Bluetooth settings first if it's a Bluetooth Classic SPP device, then pick the resulting COM port from the browser's port chooser.

### PATH C — Direct WebUSB
Uses the browser's native WebUSB API to claim the printer's USB interface directly and write to its bulk OUT endpoint.

### PATH D — Local Node.js Serial Bridge
Backed by `app/api/status`, `app/api/ports`, and `app/api/print` (Next.js Route Handlers using the `serialport` package). Useful for browsers without Web Serial/WebUSB support, or for scripting print jobs server-side. Select the COM port and baud rate, then print — the server opens the port, writes the bytes, and closes it.

---

## 📝 XML Markup Reference

### 1. 50mm × 50mm Square Label Sample
```xml
<?xml version="1.0" encoding="UTF-8"?>
<label title="50x50mm Square Label" media="gap" width="50" height="50">
  <title align="center">ARTISAN CO.</title>
  <p align="center" bold="true">ROASTED COFFEE</p>

  <divider char="-" length="30"/>

  <qr size="5" ecc="M" align="center">https://qr.artisan.co/lot/2026-5050</qr>

  <p align="center" bold="true">ETHIOPIA YIRGACHEFFE</p>
  <row left="NET WT: 250G" right="$16.50"/>
  <p align="center">BATCH: #8820 | 50x50mm</p>
</label>
```

### 2. Supported XML Tags
| Tag | Attributes | Description |
| :--- | :--- | :--- |
| `<title>` / `<h1>` | `align="center|left|right"` | Emphasized double-size heading |
| `<subtitle>` / `<h2>` | `align="center|left|right"` | Emphasized tall heading |
| `<p>` / `<text>` | `bold="true"`, `underline="true"`, `align="center"` | Standard text paragraph |
| `<row>` / `<item>` | `left="Name"`, `right="$10.00"`, `bold="true"` | Justified two-column item line |
| `<qr>` | `size="1-16"`, `ecc="L|M|Q|H"`, `align="center"` | Native ESC/POS Model 2 QR Code |
| `<barcode>` | `type="CODE128|EAN13"`, `height="60"`, `width="2"` | Native 1D Barcode with HRI |
| `<divider/>` | `char="-"`, `length="32"` | Horizontal separator line |
| `<feed/>` | `lines="2"` | Advances paper `n` lines |
| `<cut/>` | `type="full|partial"` | Triggers hardware paper cutter |

### 3. Generic XML Extractor Mode
If your XML has arbitrary tags that don't match the schema above, toggle **"Generic Text Extractor"**. The parser recursively extracts text from all nodes in document order (1 line per node).

### 4. XPML / TSPL
The XPML tab (`/qrprinting`) accepts raw TSPL label scripts (`SIZE`, `GAP`, `DIRECTION`, `TEXT`, `QRCODE`, `BARCODE`, `BAR`, `BOX`, `REVERSE`), including Windows spooler-wrapped scripts (`<xpml><page>...</page></xpml>`), and renders a live 2D die-cut label preview sized directly from the script.

---

## 🛠️ Project Structure

```
├── app/
│   ├── page.tsx                    # "/" — quick BLE paste-and-print
│   ├── qrprinting/page.tsx         # "/qrprinting" — full Studio (4-path connection, XML/XPML editor, preview, hex inspector)
│   ├── custom-print/page.tsx       # "/custom-print" — badge label printer
│   └── api/
│       ├── status/route.ts         # GET  /api/status — bridge health check
│       ├── ports/route.ts          # GET  /api/ports   — list COM ports
│       └── print/route.ts          # POST /api/print   — write bytes to a COM port
├── lib/
│   ├── printer/connection.ts       # Shared BLE / Web Serial / WebUSB / bridge transport layer
│   ├── xml-parser.ts               # XML + XPML/TSPL parser → print command AST
│   ├── escpos-builder.ts           # ESC/POS & TSPL command compiler
│   └── qr-canvas.ts                # Offline QR canvas renderer for preview
├── types/web-hardware.d.ts         # Ambient types for Web Bluetooth / Serial / USB
└── public/samples/                 # Sample XML and XPML templates
```

---

## 🧪 Testing & Diagnostics

Use the **ESC/POS Inspector** tab in the `/qrprinting` UI to inspect bytecode offsets, annotations, and send custom raw hex commands (e.g. `1B 40 1D 56 00`). The **1-Click Diagnostic Tests** panel sends feed/text/QR/TSPL/beep/cut test jobs to whichever path is currently connected.
