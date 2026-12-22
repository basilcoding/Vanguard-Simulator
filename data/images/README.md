# Local Card Images Drop Folder

Place your local card image files (`.png`, `.jpg`, `.jpeg`, `.webp`) in this directory (`data/images/`) or upload them directly from the Admin Review UI (`http://localhost:5174`).

Then click **"Scan Local Images"** in the Admin UI (or POST `/api/pipeline/scan-images`) to queue them through the Gemini Multi-Agent Pipeline:

1. `sharp` normalization & crop
2. Dual extraction (Extractor A + Extractor B)
3. Comparator & Text Adjudicator
4. Human Source Text Confirmation
5. Dual compilation (Compiler A + Compiler B from live Primitive Registry)
6. Schema Gate + Dual Compile Compare + Repair Loop (max 3 rounds)
7. Deterministic Back-Translation
8. Semantic Verifier + Red-Team Verifier + Rules Referee (CR 4.59 FTS5)
9. Generated Positive/Negative/Red-Team Engine Tests
10. Human Per-Card Verify Sign-Off
