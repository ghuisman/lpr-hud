# LPR-HUD voor je Android-telefoon

Een web-app die je telefooncamera gebruikt. Hij tekent de HUD live over het beeld en kan opnemen mét overlay. Op je beginscherm gezet werkt hij als een gewone app, schermvullend.

Chrome geeft de camera alleen vrij aan een https-site. Zet de map daarom één keer online. Dat is gratis, en je hebt er geen code voor nodig.

## Online zetten (kies één manier)

### A. GitHub Pages (blijvend, gratis)
1. Maak een account op github.com en kies **New repository**. Geef het een naam, bijv. `lpr-hud`, en maak het **Public**.
2. Klik op **uploading an existing file** en sleep alle bestanden uit deze map erin. Klik op **Commit changes**.
3. Ga naar **Settings → Pages**. Kies bij *Branch* `main` en `/ (root)` en klik op **Save**.
4. Na ongeveer een minuut staat je app op `https://<jouwnaam>.github.io/lpr-hud/`.

### B. Netlify Drop (het snelst)
1. Ga op je computer naar app.netlify.com/drop.
2. Sleep deze hele map in het venster.
3. Je krijgt meteen een https-link. Maak een gratis account aan om de site te bewaren, anders verloopt hij.

## Op je telefoon
1. Open de link in **Chrome** en tik op **Start camera**. Geef toestemming voor camera, locatie (GPS-snelheid) en microfoon (geluid bij opnames).
2. Kies in het menu ⋮ voor **App installeren** of **Toevoegen aan startscherm**. Daarna start de app schermvullend vanaf je beginscherm.
3. Bij de eerste start wordt het detectiemodel geladen (ongeveer 5 MB). Daarna zit het in de cache en start de app ook zonder bereik.

## Bediening
- **Rode knop:** opname starten of stoppen. Daarna kies je **Opslaan** (komt in Downloads) of **Delen** (bijv. naar Google Foto's of Instagram). Chrome neemt meestal op als mp4, op oudere versies als webm.
- **⚙ Instellingen:** naam van de unit, km/u of mph, kijkhoek van de camera, detectiegevoeligheid, blur aan/uit, geluid aan/uit. Je keuzes worden onthouden.
- **⛶ Volledig scherm:** zet het beeld liggend vast.

## Goed om te weten
- **Snelheid** komt van de GPS van je telefoon. Binnen of stilstaand staat er `GPS WAIT`.
- **Afstand en relatieve snelheid** van andere auto's zijn schattingen op basis van hoe groot ze in beeld zijn. Klopt de afstand niet goed, pas dan de kijkhoek aan. De meeste hoofdcamera's zitten tussen 65° en 80°.
- **Kentekens** worden geblurd op de plek waar het kenteken meestal zit: midden-onder op de auto. Er wordt niets uitgelezen of opgezocht. Controleer je opname voordat je hem online zet.
- **Detectiesnelheid:** de detectie draait op de grafische chip van je telefoon, meestal 5–15 keer per seconde. Het camerabeeld zelf loopt vloeiend op 30 fps.
- **Gebruik:** bedien de app niet tijdens het rijden. Zet je telefoon in een houder en start de opname vóór je wegrijdt.
