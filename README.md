# 🖨️ Scanlife / Xprinter XP-Q600 Thermal Print Studio

A local, zero-configuration web application and local bridge for printing receipt and label content from XML files to the **Scanlife / Xprinter XP-Q600** (3-inch / 80mm portable thermal printer with USB + Bluetooth, ESC/POS compatible).

Supports **Path A (Web Bluetooth / BLE)**, **Path B (Classic Bluetooth / Serial SPP Bridge)**, custom XML schemas, and dedicated **50mm × 50mm label printing**.

---

## 🚀 Quick Start

### 1. Install & Launch
Run in terminal:
```bash
npm install
npm start
```
Open your browser at **[http://localhost:3000](http://localhost:3000)** (or `http://localhost:3001` if port 3000 is occupied).

> [!IMPORTANT]
> Web Bluetooth (**Path A**) requires a secure context (`http://localhost` or `https://`). Do not open `index.html` via `file://`.

---

## 🏷️ 50mm × 50mm Label Mode

The XP-Q600 supports die-cut gap labels and continuous thermal rolls:

1. In the **Print Settings** sidebar:
   - **Media Type**: Set to `Label (Die-cut Gap Media)`.
   - **Label Size Preset**: Select `50mm × 50mm (Square Label - 400×400 dots)`.
   - **Cut / Feed Action**: Set to `Form Feed to Gap Only (Label Default)`.
2. Click the quick template button: **`🏷 50×50mm Label`**.
3. The on-screen simulator will automatically resize to match the physical 50mm × 50mm proportions and render your QR code, text, and item layout.

---

## 📡 Architecture: Path A vs Path B

### PATH A — Web Bluetooth (BLE)
*Used if your printer communicates over Bluetooth Low Energy.*

1. Turn on the printer and ensure Bluetooth is active.
2. Open **[http://localhost:3000](http://localhost:3000)** in **Google Chrome** or **Microsoft Edge**.
3. In the left panel, stay on **Path A: Web BLE** and click **Scan for Bluetooth Printer**.
4. Select your printer in the Chrome Bluetooth pairing popup.
5. The application auto-detects standard thermal printer GATT services:
   - Nordic UART (`6e400001-b5a3-f393-e0a9-e50e24dcca9e`)
   - HM-10 Serial (`0000ffe0-0000-1000-8000-00805f9b34fb`)
   - ISSC Transparent UART (`49535343-fe7d-4ae5-8fa9-9fafd205e455`)
   - Or any discovered writable characteristic.
6. Click **Send to Thermal Printer**. Data is transmitted in 20-byte paced chunks.

---

### PATH B — Local Serial / SPP Bridge (Classic Bluetooth / USB)
*Used if your printer uses Bluetooth Classic SPP (Serial Port Profile) or USB virtual COM port.*

#### Step 1: Pair the Printer in Windows
1. Open **Windows Settings > Bluetooth & devices**.
2. Click **Add device > Bluetooth**.
3. Select your printer (e.g. `XP-Q600`, `Printer001`, or `POS-80`).
4. Enter PIN if prompted (usually `0000` or `1234`).
5. Windows will create an outgoing Virtual COM port (e.g., `COM3`, `COM4`, `COM5`).

#### Step 2: Print via Bridge
1. Run `npm start` to start `server.js`.
2. In the web UI, click **Path B: Serial Bridge**.
3. Select your COM port from the dropdown (click the refresh icon if needed).
4. Baud Rate: `9600` (default for XP-Q600) or `115200`.
5. Click **Send to Thermal Printer**. The bridge writes the raw ESC/POS bytes directly to the serial port.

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

---

## 🛠️ Project Structure

```
├── server.js               # Express server & SerialPort bridge (Path B)
├── test-escpos.js          # Pipeline verification unit test
├── package.json            # Dependencies: express, cors, serialport, @xmldom/xmldom
└── public/
    ├── index.html          # Thermal Print Studio Single Page App
    ├── styles.css          # Modern dark dashboard & physical thermal paper simulator
    ├── app.js              # Application controller (Web BLE, Bridge API, Preview)
    ├── xml-parser.js       # Modular XML parser (Generic + Smart AST)
    ├── escpos-builder.js   # ESC/POS command compiler (Init, QR, Barcode, Cut, Gap)
    ├── qr-canvas.js        # Offline QR canvas simulator for visual preview
    └── samples/
        ├── label-50x50.xml      # 50x50mm square label
        ├── receipt-simple.xml   # Sales receipt with QR code
        ├── label-shipping.xml   # Shipping label with barcode
        ├── label-product.xml    # Product price tag
        └── generic-doc.xml      # Generic nested XML sample
```

---

## 🧪 Testing & Diagnostics

- Run tests in terminal:
  ```bash
  npm test
  ```
- Use the **ESC/POS Inspector** tab in the UI to inspect bytecode offsets, annotations, and send custom raw hex commands (e.g. `1B 40 1D 56 00`).
