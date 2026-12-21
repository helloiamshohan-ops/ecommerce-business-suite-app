# Thermal Print — printer research & settings (MERQO e-Commerce Suite)

Researched 2026-12-21 for the Bangladesh market. Applies to the thermal
print kinds in `src/main/print.ts`: `thermal58`, `thermal80` (order
label/slip) and `thermal80-zreport` (day-end Z-report).

## Verified anchors

| Class | Paper (roll) width | Printable width | Dots/line @203 dpi (8 dots/mm) | Non-printable edge bands |
|---|---|---|---|---|
| 58mm (2-inch) | 57.5 ± 0.5mm | **48mm** | **384** | ~4.75mm each side |
| 80mm (3-inch) | 79.5 ± 0.5mm | **72mm** | **576** | ~3.75mm each side |

- The paper is wider than the print head. Anything designed outside the
  printable width is clipped, so MERQO fixes thermal content to exactly
  48mm / 72mm, centred on the paper, with 1mm internal safe padding
  inside the printable width (guards against driver/paper-guide offset).
- Rolls are continuous: there is no fixed page length. MERQO sets
  `@page { size: 58mm 297mm; margin: 0 }` / `80mm 297mm` because
  Chromium (Electron's print engine) ignores `size: 58mm auto` — `auto`
  is not a valid second component of the CSS `size` property — and
  falls back to Letter. 297mm is the standard roll-paper definition in
  Windows drivers (e.g. "80 x 297mm"); the body height is auto, content
  flows to its natural length, and the driver/printer cuts (auto-cutter
  models) or the user tears at job end. Bottom padding (3mm default)
  is the cut margin so the last line is not clipped by the cutter/tear bar.
- **No signature provision on thermal kinds** (owner rule): no signature
  line, label or blank signing space on 58/80mm labels, slips or the
  thermal Z-report. A4 invoice/slip (and other A4 documents) keep the
  generous 20mm clear signing space above the signature line.
- Tracking ID prints as large plain text first (primary), barcode
  secondary beneath it, with the Code 39 quiet zone (≥10 narrow modules
  each side) baked into the SVG so it stays inside the printable width.

## Model table (common in Bangladesh)

| Model | Paper | Printable | Resolution | Speed | Cutter |
|---|---|---|---|---|---|
| Xprinter XP-58IIH | 57.5 ± 0.5mm (Ø60mm roll) | 48mm / 384 dots | 203 dpi | 90 mm/s | Manual tear bar |
| Xprinter XP-80 series (e.g. XP-80T) | 79.5 ± 0.5mm (Ø80mm) | 72mm / 576 dots (512-dot mode on some variants) | 203 dpi | 160–200 mm/s (variant-dependent; XP-Q808K up to 230 mm/s) | Auto (most variants) |
| Epson TM-T20III | 79.5 ± 0.5mm, also accepts 57.5 ± 0.5mm | 72mm / 576 dots on 80mm paper | 203 × 203 dpi | 250 mm/s | Auto (partial cut) |
| Epson TM-T82III | 79.5 ± 0.5mm, also accepts 58mm | 72 ± 0.5mm on 80mm paper; **52.5 ± 0.5mm on 58mm paper** | 203 × 203 dpi | Max 250 mm/s | Auto |
| Rongta RP80 (RP80 IV-USE etc.) | 79.5 ± 0.5mm (Ø80mm) | 72mm / 576 dots | 203 dpi (8 dots/mm) | 250 mm/s | Auto |
| Generic POS58 (no-name 58mm) | 57.5 ± 0.5mm | 48mm / 384 dots | 203 dpi | ~70–110 mm/s | Usually manual tear bar |
| Generic POS80 (no-name 80mm) | 79.5 ± 0.5mm | 72mm / 576 dots | 203 dpi | ~200–260 mm/s | Usually auto |

Notes:

- Epson 80mm printers loaded with a 58mm roll can print 52.5mm wide —
  wider than a true 58mm printer's 48mm. MERQO's 48mm design is the safe
  common denominator and prints correctly (centred) on both.
- Some Xprinter 80mm variants offer a 512-dot mode (42 Font-A columns
  instead of 48); leave the driver at 576 dots / 72mm for MERQO output.
- Speed does not affect layout; it only matters for queue throughput.
  58mm units (≤90 mm/s, tear bar) suit low-volume counters; 80mm units
  (200+ mm/s, auto-cutter) suit dispatch desks printing many slips.

## Windows driver / print-dialog settings guidance

1. Install the vendor Windows driver (Xprinter / Epson APD / Rongta /
   generic POS driver) and set the printer as the Windows default if it
   is the shop's main slip printer.
2. **Paper size**: in Printing Preferences, select the roll size that
   matches the loaded paper — `58 x 297mm` (or "58mm roll") for 58mm
   printers, `80 x 297mm` (or "80mm roll") for 80mm printers. Never
   leave it on A4/Letter: the driver then scales or offsets the job and
   text falls off the printable width. If the driver offers a custom
   size, width = 58mm/80mm, length = 297mm (or the driver's max).
3. **Margins: none / 0mm** in the print dialog (MERQO already centres
   the 48/72mm content and adds its own safe padding).
4. **Scale: 100%** — turn off "Fit to page" / "Shrink to fit". Scaling
   shrinks the barcode modules and can make it unscannable.
5. Orientation: portrait. Colour: monochrome/black (thermal heads are
   1-bit; MERQO thermal output is already grayscale-safe).
6. Auto-cutter (80mm models): enable "cut after each job / document" in
   the driver so each slip separates; keep the default feed-before-cut
   so the footer is not clipped. 58mm tear-bar models: tear upward
   against the serrated edge after printing finishes.
7. If output is shifted left/right or clipped on one side, the usual
   causes are (in order): wrong paper size in the driver, scale not
   100%, margins not none, or a 58mm roll loaded off-centre in an 80mm
   printer (use the paper guide). If everything prints but very faint,
   check paper quality/orientation (thermal side faces the head) and
   the driver's density/darkness setting — not a MERQO setting.
8. In MERQO Settings, choose the thermal width (58/80) that matches the
   loaded roll; the print font size/margin/alignment settings are
   honoured inside the printable width.

## Sources

- Xprinter XP-58IIH specs (57.5±0.5mm paper, 48mm print width,
  384 dots/line, 203 dpi, 90 mm/s): https://www.techlandbd.com/xprinter-xp-58iih-receipt
- Epson TM-T20III (79.5±0.5 / 57.5±0.5mm paper, 203 dpi, 250 mm/s):
  https://www.epson.eu/en_EU/products/printers/pos-printers/pos-printers/pc-pos-printers/epson-tm-t20iii-%28011%29%3A-usb-%2B-serial%2C-ps%2C-blk%2C-eu/p/28149
- Epson TM-T82III (72±0.5mm print width on 80mm, 52.5±0.5mm on 58mm,
  203 dpi, max 250 mm/s): https://www.epson.com.au/products/receipt-printers/receipt-printers/tmt82iii
- Rongta RP80 (79.5±0.5mm paper, 72mm effective width, 576 dots/line,
  203 dpi, 250 mm/s): https://dreamtechbd.com/rongta-rp80-iv-use-80mm-thermal-pos-receipt-printer
- Xprinter XP-80T (79.5±0.5mm media, 72mm print width, 576/512 dots):
  https://mc999.co.uk/item/002FD6/xprinter-xp-80t-80mm-qr-code-supermarket-receipt-label-thermal-printer-spec-usb-eu-plug
- Generic POS58/POS80 geometry (48mm/384 dots, 72mm/576 dots @203 dpi,
  typical speeds): https://dcapos.com/80mm-vs-58mm-thermal-receipt-printer-what-the-width-changes/
