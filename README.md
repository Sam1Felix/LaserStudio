<p align="center"><img src="build/icon.png" width="96" alt="LaserStudio" /></p>

<h1 align="center">LaserStudio</h1>

<p align="center">
A simple, safe desktop app for GRBL diode lasers, tested on the <b>Sculpfun SF-A9</b>.<br/>
Created by <b>Lowegate Studio</b><br/>
<a href="#italiano">Italiano</a> · <a href="#english">English</a> · <a href="#deutsch">Deutsch</a>
</p>

<p align="center">
<img src="docs/screenshots/design.png" width="98%" alt="Design editor" />
<img src="docs/screenshots/materials.png" width="49%" alt="Materials library" />
<img src="docs/screenshots/job.png" width="49%" alt="Job" />
<img src="docs/screenshots/tests.png" width="49%" alt="Test grids" />
<img src="docs/screenshots/ai.png" width="49%" alt="AI assistant" />
</p>

## Tested materials · Materiali provati · Getestete Materialien

Every preset in the app comes from a real test on a Sculpfun SF-A9, module set to **20 W**, 0.1 mm line spacing.

| Material | Operation | Speed (mm/min) | Power | Result |
|---|---|---|---|---|
| Bamboo cutting board | Engrave | 4500 | 40% | ✅ even dark tone |
| Glass + acrylic paint (roller rotary) | Engrave | 2000 | 50% | ✅ clean frosted mark, wash the paint off |
| Natural stone slab | Engrave | 2000 | 80% | ⏳ 1000 @ 100% glazes yellow |
| Corrugated cardboard | Engrave, dark | 6000 | 20% | ✅ even dark brown |
| Corrugated cardboard | Engrave, deep (shows the flutes) | 6000 | 40% | ✅ relief effect |
| Corrugated cardboard 1.5–2 mm | Cut, 1 pass | 1500 | 100% | ✅ part drops out cleanly |
| Coloured transparent acrylic 3 mm (orange) | Engrave | 1500 | 20% | ✅ even frosted white; above 40% it bubbles |
| Coloured transparent acrylic 3 mm (orange) | Cut, 3 passes | 400 | 100% | ✅ glossy edges |

<table>
<tr>
<td align="center"><img src="docs/photos/bamboo-test-grid.jpg" height="260"/><br/><sub>Bamboo: test grid</sub></td>
<td align="center"><img src="docs/photos/bamboo-cutting-board.jpg" height="260"/><br/><sub>Bamboo: finished board</sub></td>
<td align="center"><img src="docs/photos/cardboard-test.jpg" height="260"/><br/><sub>Cardboard: engrave + cut test</sub></td>
<td align="center"><img src="docs/photos/cardboard-box-logo.jpg" height="260"/><br/><sub>Cardboard box: Lowegate logo</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/photos/glass-painted.jpg" height="260"/><br/><sub>Glass coated with acrylic paint</sub></td>
<td align="center"><img src="docs/photos/rotary-setup.jpg" height="260"/><br/><sub>Roller rotary setup</sub></td>
<td align="center"><img src="docs/photos/glass-test-grid.jpg" height="260"/><br/><sub>Glass: test grid</sub></td>
<td align="center"><img src="docs/photos/glass-logo.jpg" height="260"/><br/><sub>Glass: finished logo</sub></td>
</tr>
<tr>
<td align="center"><img src="docs/photos/stone-test-grid.jpg" height="260"/><br/><sub>Stone: test grid</sub></td>
<td align="center" colspan="2"><img src="docs/photos/stone-logo.jpg" height="260"/><br/><sub>Stone: logo</sub></td>
<td align="center"><img src="docs/photos/machine-sf-a9.jpg" height="260"/><br/><sub>The test machine</sub></td>
</tr>
</table>

---

## Italiano

LaserStudio è un programma per Windows che comanda il laser direttamente dalla porta USB, senza passare da software complicati.

**Cosa fa**
- **Lavoro**: trascini un logo, scegli il materiale e la dimensione. Il programma ritaglia da solo lo sfondo e prepara l'incisione. Poi tre pulsanti: *Zero qui*, *Cornice (laser spento)*, *Avvia laser*.
- **Disegno**: un editor vettoriale pensato per il laser, in stile Inkscape. Forme (rettangolo con angoli arrotondati, cerchio, poligono, stella, linea), testo con i caratteri del PC, loghi PNG/JPG/SVG; sposta, ridimensiona, ruota, specchia, allinea, duplica, annulla. **Livelli laser** (incisione, linea, taglio) ognuno con le sue impostazioni o un materiale della libreria. **Vettorizza** immagini e testi per tagliarli e **Contorno** automatico per targhette e adesivi. Salva il progetto (.lsd), esporta SVG, manda al laser: prima le incisioni, poi i tagli (prima i fori interni).
- **Materiali**: una libreria di impostazioni già provate (bambù, vetro con rotativo, pietra, cartone…) che cresce a ogni prova.
- **Prove**: griglie di incisione e prove di taglio in pochi minuti, per trovare le impostazioni giuste su un materiale nuovo.
- **Macchina**: movimento manuale, homing, profili *Piano* e *Rotativo a rulli* applicati e **verificati** sulla macchina, taratura guidata del rotativo, console GRBL.
- **Registro**: ogni lavoro salvato con impostazioni, risultato e foto.
- **Sicurezza**: lista di controllo prima di ogni accensione del laser (occhiali, fuoco, presenza, estintore/spruzzino), pulsante STOP sempre visibile, tasto Esc per fermare.
- **Assistente AI**: chat con Claude, OpenAI, Gemini o Ollama (locale), che vede la fotocamera e conosce materiali e registro. Le chiavi API restano cifrate sul PC.
- **Server MCP locale**: un assistente AI (Claude Code, Claude Desktop…) può vedere fotocamera e stato e preparare il lavoro; cornice e accensione chiedono sempre la conferma nell'app.
- Lingue: italiano, inglese, tedesco.

**Installazione**: scarica `LaserStudio-…-Setup.exe` (o la versione *portable*) dalla pagina [Releases](../../releases) e avvialo. Chiudi LaserGRBL o altri programmi che usano la porta del laser.

> ⚠️ Le impostazioni dei materiali sono state trovate su una Sculpfun SF-A9 con modulo impostato a **20 W**. Su altre macchine fai sempre prima una prova dalla scheda *Prove*.

## English

LaserStudio is a Windows app that drives your laser directly over USB, without complicated software.

**Features**
- **Job**: drop a logo, pick a material and a size. Background removal and cropping are automatic. Then three buttons: *Zero here*, *Frame (laser off)*, *Start laser*.
- **Design**: a vector editor made for the laser, Inkscape-style. Shapes (rounded rectangle, circle, polygon, star, line), text with your PC's fonts, PNG/JPG/SVG logos; move, resize, rotate, mirror, align, duplicate, undo. **Laser layers** (engrave, line, cut), each with its own settings or a material from the library. **Vectorize** images and text to cut them, and automatic **Outline** for plaques and stickers. Save the project (.lsd), export SVG, send to the laser: engraving first, then cuts (inner holes first).
- **Materials**: a library of proven settings (bamboo, glass on a rotary, stone, cardboard…) that grows with every test.
- **Tests**: engrave grids and cut tests in a few minutes, to dial in a new material.
- **Machine**: jogging, homing, *Flatbed* and *Roller rotary* profiles written to the controller and **read back to verify**, guided rotary calibration, GRBL console.
- **Log**: every job saved with settings, result and photo.
- **Safety**: checklist before every laser start (goggles, focus, presence, fire control), STOP button always visible, Esc key to stop.
- **AI assistant**: chat with Claude, OpenAI, Gemini or Ollama (local) that sees the camera and knows your materials and log. API keys stay encrypted on your PC.
- **Local MCP server**: an AI assistant (Claude Code, Claude Desktop…) can see the camera and machine state and prepare the job; frame and laser start always need confirmation in the app.
- Languages: Italian, English, German.

**Install**: download `LaserStudio-…-Setup.exe` (or the *portable* build) from [Releases](../../releases). Close LaserGRBL or any other program using the laser's port.

> ⚠️ Material presets were found on a Sculpfun SF-A9 with the module set to **20 W**. On other machines always run a test from the *Tests* tab first.

## Deutsch

LaserStudio ist eine Windows-App, die deinen Laser direkt über USB steuert, ohne komplizierte Software.

**Funktionen**
- **Auftrag**: Logo hineinziehen, Material und Größe wählen. Hintergrund und Zuschnitt werden automatisch erkannt. Dann drei Knöpfe: *Nullpunkt hier*, *Rahmen (Laser aus)*, *Laser starten*.
- **Design**: ein Vektor-Editor für den Laser, im Stil von Inkscape. Formen (abgerundetes Rechteck, Kreis, Polygon, Stern, Linie), Text mit den Schriften des PCs, PNG/JPG/SVG-Logos; verschieben, skalieren, drehen, spiegeln, ausrichten, duplizieren, rückgängig. **Laser-Ebenen** (Gravur, Linie, Schnitt) mit eigenen Einstellungen oder einem Material aus der Bibliothek. Bilder und Text **vektorisieren** zum Schneiden und automatische **Kontur** für Schilder und Aufkleber. Projekt speichern (.lsd), SVG exportieren, an den Laser senden: zuerst Gravur, dann Schnitte (innere Löcher zuerst).
- **Materialien**: eine Bibliothek erprobter Einstellungen (Bambus, Glas mit Rotation, Stein, Karton…), die mit jedem Test wächst.
- **Tests**: Gravurraster und Schnitttests in wenigen Minuten.
- **Maschine**: Verfahren, Referenzfahrt, Profile *Flachbett* und *Rollen-Rotation*, die geschrieben und **zur Kontrolle zurückgelesen** werden, geführte Rotationskalibrierung, GRBL-Konsole.
- **Protokoll**: jeder Auftrag mit Einstellungen, Ergebnis und Foto.
- **Sicherheit**: Checkliste vor jedem Laserstart, STOP-Knopf immer sichtbar, Esc zum Anhalten.
- **KI-Assistent**: Chat mit Claude, OpenAI, Gemini oder Ollama (lokal), der die Kamera sieht und Materialien und Protokoll kennt. API-Schlüssel bleiben verschlüsselt auf dem PC.
- **Lokaler MCP-Server**: ein KI-Assistent (Claude Code, Claude Desktop…) sieht Kamera und Maschinenstatus und bereitet den Auftrag vor; Rahmen und Laserstart brauchen immer eine Bestätigung in der App.
- Sprachen: Italienisch, Englisch, Deutsch.

**Installation**: `LaserStudio-…-Setup.exe` (oder die *portable* Version) unter [Releases](../../releases) herunterladen. LaserGRBL und andere Programme, die den Port nutzen, schließen.

> ⚠️ Die Materialwerte stammen von einer Sculpfun SF-A9 mit Modul auf **20 W**. Auf anderen Maschinen immer zuerst einen Test im Tab *Tests* machen.

---

## Community: share your settings · Condividi le tue impostazioni · Teile deine Einstellungen

LaserStudio gets better with every material someone tests. Ran a test grid on a material that is not in the library, or found better values for one that is? Share it:

1. Run a test from the **Tests** tab and photograph the result.
2. Open an issue with the **Material settings** template ([New issue](../../issues/new/choose)): machine, module power, material, speed, power, passes, and the photo.
3. Proven settings are added to `data/defaults.json` and ship in the next release, credited to you.

Pull requests are welcome too: bug fixes, new languages, support for other GRBL machines.

🇮🇹 Hai provato un materiale nuovo? Apri una *issue* con il modello **Material settings**, con foto e impostazioni: le aggiungiamo alla libreria con il tuo nome.
🇩🇪 Neues Material getestet? Öffne ein *Issue* mit der Vorlage **Material settings**, mit Foto und Werten: wir nehmen es mit deinem Namen in die Bibliothek auf.

## Build from source

```bash
npm install
npm start          # run
npm run dist       # build Windows installer + portable exe into dist/
```

Requirements: Node.js 20+. Serial access uses [`serialport`](https://serialport.io/).
Controller assumptions: GRBL 1.1 with laser mode (`$32=1`) and `$30=1000`.

## MCP server

Enable it in **Settings → MCP server**. It listens on `http://127.0.0.1:8787/mcp` (Streamable HTTP, local connections only; optional bearer token). With Claude Code:

```bash
claude mcp add --transport http laserstudio http://127.0.0.1:8787/mcp
```

Tools: `get_status`, `camera_snapshot`, `list_materials`, `get_log`, `set_job_settings`, `request_frame`, `request_start`, `stop`.
`request_frame` and `request_start` only *ask*: the user confirms in the app (laser start goes through the safety checklist). `stop` is always allowed.

## AI providers

Claude uses the official `@anthropic-ai/sdk` (default model `claude-opus-5-6`, with server-side refusal fallback enabled). OpenAI, Gemini and Ollama are called over their HTTP APIs; use **List models** in Settings to pick a model your key can access. Keys are stored with Electron `safeStorage` (Windows DPAPI) and are never exposed to the UI.

## Safety & disclaimer

Lasers can cause eye injury and fire. Always wear goggles rated for your laser's wavelength, never leave the machine unattended while it runs, and keep a way to put out a flame at hand.
LaserStudio is created and maintained by **Lowegate Studio**.
This software is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)).
LaserStudio is an independent project and is **not affiliated with or endorsed by Sculpfun**. Product names are used only to describe compatibility.
