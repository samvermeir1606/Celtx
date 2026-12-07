# Scriptdesk

A scriptwriting tool in the spirit of the old Celtx desktop app. It runs in the browser as a plain static site, so it works on GitHub Pages. There is no server, database or account. Your work lives in a project file on your own computer.

## Features

- **Script editor that formats as you type.** Use Enter and Tab to move between Scene Heading, Action, Character, Parenthetical, Dialogue, Transition and Shot.
- **Exact pages:** a page engine lays the script out the way production scripts are paginated (55 lines, scene headings never left alone at the bottom of a page, speeches split after a sentence with **(MORE)** and **(CONT'D)**, dual dialogue side by side). The editor shows where every page starts (the *Pages* checkbox), and every page number in the app comes from it.
- **PDF:** Export → *PDF — exact pages* makes the PDF itself, in Courier, so it is the same in every browser. It can include the title page, scene numbers in both margins, and revision marks, or only the revised pages. Printing (Ctrl+P) uses the same pages.
- **Production revisions:** *Production ▾* locks the scene numbers. New scenes then get numbers like 12A, and deleted scenes print as OMITTED. *Start a revision* (Blue, Pink, Yellow…) marks every changed line with an asterisk, and revised pages carry the revision name and date in their header. You can also print only the revised pages.
- **Focus mode** (◎ Focus or Ctrl+Shift+Enter): only the page. The line you're on stays at the same height, other paragraphs fade, and there's an optional dark page. Esc leaves.
- **Outline:** acts and scenes as a list. Drag scenes or act breaks to reorder the script, and edit synopses. You can also drag scenes in the sidebar's scene list.
- **Scene purpose cards:** for each scene, whose scene it is, what they want, what's in the way, what changes things, and whether it ends better or worse. Reports → Health shows which scenes turn and lists scenes where nothing changes.
- **Character arcs** (the *Arcs* tab): track something that changes in a character, scene by scene from 0 to 10, drawn as lines next to the tension curve. Sliders for the characters in a scene also appear in the scene panel.
- **Spell check that knows your script** (ABC in the toolbar): a US English dictionary (downloaded once) that doesn't flag your characters, locations or catalog names. Right-click a word for suggestions or to add it to the project dictionary.
- **Keyboard first:** Ctrl+K opens every command, view, element, scene, document and catalog item; menus work with the arrow keys.
- **Dual dialogue:** put the cursor in a speech and press ⇉ Dual (Ctrl+D) to have it spoken at the same time as the speech before. The editor marks the pair; printing, PDF, review copies, Final Draft (`<DualDialogue>`) and Fountain (`^`) put them side by side.
- **Bold, italic and underline** inside the script (Ctrl+B, Ctrl+I, Ctrl+U, or the B I U buttons). The formatting is kept in Fountain (`**bold**`, `*italic*`, `_underline_`), Final Draft, Celtx imports, printing and review copies.
- **Seven script types:** Screenplay, TV Drama (single camera), Sitcom (multi-camera), Stage Play, Audio Play, Comic Book and AV Script (two columns: video on the left, audio on the right). Comic pages and panels are numbered automatically.
  - **TV** scripts have act breaks (Teaser, Act One… End of Act One), each act starts a new page when printed, and the title page has an Episode line.
  - **Sitcoms** use the multi-camera layout: lettered scenes (A, B, C), action in capitals, double-spaced dialogue, and every scene on a new page.
- **Autocomplete** for character names, `INT.`/`EXT.`, locations, times of day, transitions and `(V.O.)`/`(O.S.)`.
- **Home:** the project's front page. It has the logline, pages, words, running time, today's writing goal, what needs attention (open comments, scenes without a synopsis, uncast parts, unscheduled scenes, unpriced items, empty beats, locations not on the map), recently changed documents, the cast, the tension curve and every document.
- **Search everything** (🔍 or Ctrl+Shift+F) across scripts, scene synopses and notes, comments, scene versions, notes, the catalog, storyboards, beat boards, timelines, mood boards, schedules, relationships and budgets. Each result opens the right place.
- **Links everywhere:** every catalog item has an **Everywhere** section with its relationships, storyline line, storyboard shots, beat-board cards, mood boards, shoot days, map pin, budget line and comments. Ctrl+click a character name or a scene heading in the script to open its catalog page.
- **Voice check:** all of a character's lines in a row, with their habits: speech length, how varied their words are, questions and exclamations, favourite words, phrases they repeat, and words only they use. You can compare two characters side by side (Reports → Characters, Home, or the character's catalog page).
- **Scene temperature:** a calm-to-intense slider in the scene panel. Index cards show it, and Health and Home draw the tension curve.
- **Read time and screen time:** the table read times every scene it reads from start to end, and the scene panel has a stopwatch for rehearsals. Reports → Health compares estimate and measured time per scene and gives the running time.
- **Project tree** that can hold several scripts plus the other documents below, sorted into **folders**. Drag a document onto a folder, or use its ⋯ menu.
- **Find & replace** (Ctrl+F, Ctrl+H) in one script or all of them, with match case and whole words. **Rename character** changes a name everywhere: cues, dialogue and action, the catalog, the storyline, storyboard captions and beat board cards.
- **Comments** on selected words or a line (Ctrl+Alt+M). Commented words are highlighted, the scene panel lists the scene's comments, and you can resolve or reopen them.
- **Table read:** the browser reads the script aloud from the cursor, with a narrator for headings and action and a voice for each character. You can choose the voices and the speed.
- **Scene navigator** showing page-length estimates in eighths.
- **Scene panel** for each scene's synopsis, colour, notes, characters (detected automatically) and breakdown items (props, wardrobe, vehicles, effects…).
- **Master Catalog** shared by every script in the project, with a detailed form for each kind of item, following the old Celtx forms:
  - **Character:** a *Story core* (want, need, contradiction, a strength that becomes a weakness), a *stakes ladder* (what they could lose at the start, the middle and the climax), *wound, lie & truth*, a secret and a line they will never cross. Link the scenes where we see the need, the wound, the secret and the line crossed; a field you filled in but never linked says *Not on screen yet*. Plus physical description, personality, background, voice, arc, and *Played by* (an Actor).
  - **Actor:** roles, availability (dates they can and cannot work — the schedule warns when they are booked on one), agent, contact details, dietary and access needs, and wardrobe sizes.
  - **Crew:** department, position, kit fee, and the shoot days they are booked for (used by the budget and the call sheets).
  - **Extras:** kind (background, crowd, featured…), how many in each scene, age range and look. The budget pays them per person-day.
  - **Stunts:** what happens, risk, rehearsal days (added to the budget), coordinator, insurance, gear and safety. **Special and visual effects:** what the audience should see, practical or digital, complexity, shots, supervisor, and what to shoot on set.
  - **Location:** what the place means, who has power there, what can only happen there, its secret, how it changes, and its sound, smell, light and temperature. Plus address, contact and facility details.
  - **Wardrobe:** who wears it and in which scenes, copies, size, colour, era and fabric. **Makeup and hair:** the kind of look (injury, ageing, prosthetic…), time in the chair, what it tells us, products and allergies. **Vehicles:** what it means to the driver, picture car or background, who drives on set, make, year and plate. **Animals:** what the animal shows about its owner, what it has to do, and welfare and safety. **Weapons:** type, armourer and licence, with a warning when a blank-firing weapon has no armourer. **Sets:** the location they play, wild walls, and the same *meaning* and *senses* sections as locations. **Sound and music:** who hears it, what it stands for, the scenes it comes back in and how it changes, and the rights.
  - **Costumes:** a character can have any number of costumes. Their page has a costume plot — every scene they are in, with what they wear (several at once is fine). *Same as the scene before* and *Wear this from here to the end* make it quick, and the scene panel next to the script lets you set it per scene too.
  - **Changes through the story:** costumes, makeup, props, vehicles and sets can list their states in story order, each starting in a scene (new → muddy in scene 4 → torn in scene 9). The scene panel shows the state in every scene, the call sheet lists it, and the reports warn when it goes backwards.
  - **Props and other production items:** *In the story* (the scene where it is planted and where it pays off, what it says about its owner), plus who uses them, size, era, procurement and supplier.
  - **Discover:** an interview on every character, location and item. *Ask me something* asks one question at a time from a bank of about 100 (daily life, the past, fears, under pressure, beliefs, this story…), or your own. The answers stay on the page, print on character sheets, and are searchable.
  - **Every item:** photos, tags, your own extra fields, and a list of the scenes it appears in.
- **Setups & payoffs** (Reports): every planted item with the scenes it is set up and paid off in, warnings for payoffs that are never set up (or come first), and each character's need, wound, secret and line with the scene that shows it.
- **Continuity** (Reports): the costume plot of every character as a grid of scenes, and every item's changes, with warnings for scenes with no costume and changes that go backwards.
- **Who wants what** (Reports → Health): the main characters' wants, needs, stakes and contradictions side by side, with warnings when a want equals a need, two characters want the same thing, or the lead has nothing to lose. The Home page lists the same gaps.
- **Character sheets and actor packs:** printable pages that give an actor the full profile of their character, the scene list, and *sides* (the text of their scenes with their lines in bold).
- **Index cards** that you drag to reorder scenes.
- **Scene versions:** in the scene panel, *Save a version* keeps a copy of the scene, so you can try it another way. You can switch between versions at any time (Undo works) and compare two side by side. The scene heading stays, so storyboard, schedule and beat-board links keep working.
- **Timeline (story order vs. plot order):** your scenes in the order you tell them next to the order they happen, joined by lines. Drag to set the story order; flashbacks and flash-forwards are found and marked. You can add backstory events that are never shown, and a "when" to anything ("1962", "Day 3, night").
- **Relationship map:** characters as dots you can drag around, linked by lines such as love, family, friends, rivals, enemies, secret or ended. Each line has a short label and can be one-way, and says what each one wants from the other and what is never said between them. A line can begin at a scene and change at later scenes. The *Story so far* slider steps through the script to show how relationships change, and characters who haven't appeared yet are faded.
- **Mood board:** pictures (open, drop or paste), colour palettes (🎨 pulls the main colours out of a picture), words and links to music or clips. It can be linked to characters and locations, and prints in landscape.
- **Location map:** catalog locations as pins on an OpenStreetMap map. Place them by clicking, dragging or searching an address. It also shows each shoot day's route from the schedule with distances (straight lines) and a base camp. The map needs an internet connection; address searches are sent to OpenStreetMap, nothing else is.
- **Storyline:** a flow chart with one line per character, drawn across the moments of your story:
  - Lines bundle together when characters share a moment, split when they go separate ways, and turn into dashed lines while a character is off-screen.
  - You mark events (meetings, conflicts, turning points, revelations…) on the lines of the characters they affect.
  - You can build it from a script's scenes and update it later, or draw it by hand in the grid.
  - It downloads as SVG or prints to PDF.
- **Storyboard,** like the old Celtx one: a sequence for each scene, with a row of shots in each.
  - Every shot has a picture (open, drop or paste one), an optional drawing on top made with the built-in pen, arrow and box tools, a description, shot type, camera movement, lens, length, sound and notes.
  - Shots are numbered by scene (3A, 3B…) and can be dragged into a new order.
  - *Draft shots from the scene* suggests a shot for each action paragraph and speaker.
  - **+ Coverage** adds the usual shots for a kind of scene, named after the people in it: a two-person dialogue (master, over-the-shoulders, singles, an insert), a group scene, one person, a walk-and-talk, a phone call, action, an arrival, a discovery. Shots from the same camera position share a setup number.
  - **🧍 Figures** builds a frame without drawing: pick the shot size and simple figures of the characters appear at the right size (a close-up fills the frame with a face, a wide shot shows the whole room). Drag them, turn them (left, right, to camera, away), bring them closer, add objects and movement arrows, with thirds and safe-area lines. Works on its own or over a photo.
  - **Lined script** tab: the script with a vertical line beside it for every shot, running over the lines that shot films — the way a script supervisor marks it on set. Choose a shot, then click its first and last line. Lines no shot covers are marked red, and the lined script prints.
  - The **Shot list** tab shows every shot as an editable table, which also downloads as CSV.
  - Every shot has a lens, camera movement, **angle**, **gear** (tripod, dolly, drone…), a **setup number** and a tick for *shot*. The **Shooting order** tab groups the shots of each scene by camera setup, the way they are filmed, with *Number setups* to do it for you, and estimates the time: setup time per kind of gear, plus takes per shot (you can change both). The shooting schedule shows that estimate per day, and the call sheet lists the day's shots setup by setup.
  - **📷 Viewfinder** uses your phone or webcam as a director's viewfinder: frame lines for the storyboard's shape, the view cropped to the lens you pick (14–135mm, for a full-frame, Super 35 or Micro Four Thirds camera), and the shot's description on top. Take the picture and it becomes the shot's frame; with *then next shot* you walk a location and fill the storyboard shot by shot. With GitHub sync the pictures are on your laptop afterwards.
  - **🎬 On set** shows a shoot day's shots (from the schedule, or any scene) in shooting order, setup by setup, with big buttons for your phone: *+ Take*, tap a take for ★ good or ✗ no good, a note per take, ✓ when a shot is done. The screen stays on. The **Day report** lists every shot with its takes, good takes and notes, and prints or downloads as CSV.
  - **Play** shows the shots one after another, timed by their length, like an animatic. **🔊 Read the lines** lets the browser read the dialogue, a different voice for each character. **🎙 Record** records a guide track (read the lines yourself, hum the music) while it plays, and it plays back in time with the shots. **⬇ Video** saves the animatic as a video file, with shot numbers, subtitles and the guide track.
  - In a set sketch a camera has a **lens**, and its view wedge shows what that lens sees. A shot linked to a setup works out its **shot size** from the lens and how far the actor stands (set the scale: one grid square is 0.5 m), and warns when the camera **crosses the 180° line** between two people since the shot before, so they would swap sides on screen.
  - Prints as frames (1 across with notes beside it, 2, 3 or 4 across, a fixed number per page, with empty lines for notes), as a shot list, or as **blank storyboard pages** to draw on by hand.
  - **Export →** shot list (CSV), animatic video, and a **cutscene sheet** for Unity, Unreal or any game engine (JSON): every shot with its start time, length, shot size, focal length, angle, camera move and rig, and each line of dialogue with a voice-over ID; or just the **voice lines** as a CSV for recording.
- **Title page.**
- **Reports:** script health, scene list, characters (speeches and word counts), locations, and breakdown sheets.
  - **Health** shows scene lengths, dialogue against action per scene, who speaks where across the script, each character's share of the dialogue, the longest speeches, and things worth a look (very long scenes, one-line characters, characters who disappear in the middle).
- **Beat board:** pick a structure (three acts, Save the Cat, hero's journey, story circle, seven-point, or your own), then drag scenes onto the beats and add note cards. Empty beats show the gaps, and a scene far from where its beat usually falls is marked early or late.
- **Sketch:** a top-down plan of a set, like the old Celtx sketch tool. You draw the set once (walls, furniture), then add a **setup** for each shot with that shot's cameras, actors and movement arrows. In the storyboard, **+ New setup for this shot** makes one, starting from a copy of the previous shot's setup, and the shot shows it live. It has cameras that show what they see, lights, a boom mic, actors who face a direction, marks, furniture, doors, windows, cars and trees. You can also draw walls, movement arrows, areas and text, and put a floor plan or photo underneath. Sketches download as PNG or SVG, and a storyboard shot can use one as its camera setup.
- **Production schedule:** a strip board with strips coloured by interior/exterior and day/night, and cast numbers.
  - Drag scenes onto shoot days, or let **Auto-schedule** group them by location and day/night with a page limit per day.
  - It also has a calendar with shoot days and events, a one-line schedule, printable call sheets (cast with costumes, extras, stunts and effects, continuity, and the crew booked that day), warnings on a day (an actor who is unavailable, a stunt without rehearsal, a missing armourer or welfare officer), *mark as shot*, and an `.ics` download for calendar apps.
- **Notes** with formatting: headings, bold, italic, lists, quotes, code. **Markdown** works too: type `# `, `- `, `1. `, `> `, `**bold**`, `*italic*`, `~~strike~~`, `` `code` `` or `[link](https://…)` and it formats as you type. Pasted Markdown arrives formatted, *M↓ Markdown* switches the note to its Markdown source, and you can download notes as `.md` or open `.md` files as notes. A note can be linked to characters or locations. Their catalog page then lists the note, and **+ New note about…** files a new one in a folder such as “Character notes”.
- **[[Links]]** like in Obsidian: type `[[` in a note to link to a character, place, prop, script or another note (`[[Elsa]]`, `[[The ferry|her boat]]`). Ctrl+click a link to open it; a link to something that doesn't exist yet offers to create it as a note or catalog item. Notes and catalog pages show what links to them. `[[links]]` also work in catalog descriptions and fields and in scene synopses.
- **Connections graph** (🧠): everything in the project as dots — characters, places, props, notes, scripts — with lines for catalog links, what notes are about, `[[links]]`, who appears in the scripts, characters who share scenes, and relationship maps. Drag, zoom, hover to light up the neighbours, click for the list of links, double-click to open. Filters for each kind of dot and line, a *local graph* (only what is 1–3 steps from the selected dot), and *🧠 Graph* on every catalog page.
- **Series bible (📺):** for TV. A **season board** with episodes across and storylines (A, B, C…) down — write what each storyline does in each episode, and see where a storyline disappears for a while or an episode has no A story. **Character arcs** across the season (where each one starts, the step in every episode, where they end). **Episodes** with logline, status and their script (*+ Write it* makes a new teleplay). **The bible**: the show in a line, the *engine* that makes a new episode every week, format, tone, the pilot, future seasons — printed together as the series bible, with the world if one is connected.
- **Branching story (🎮):** for games and interactive stories. Scenes are cards on a **map**, choices are arrows. Write each scene like a screenplay (a NAME in capitals, then the line), give it choices, and point each choice at another scene. Choices can depend on what happened before (*only if* `trust >= 2 and not calledPolice`) and change it (`trust += 1; savedMira = true`); scenes can mark endings (good, bad, bittersweet, secret).
  - **Script:** the whole story numbered like a gamebook, every choice saying where it goes (“→ 7”); prints as the branching script. **Play:** click through it as a player, with the variables shown, *Back* and locked choices. **Checks:** scenes nobody can reach, dead ends, choices that lead nowhere, mistakes in conditions, variables that are never set or never used, every ending and how many ways lead to it, the shortest and longest way through.
  - **Export** to Twine (`.twee`, Harlowe), Ink (`.ink`, which Unity and Unreal can run with the ink plugins) or JSON for your own game code. The *Low Tide* example is a small game to try.
  - **Cutscenes (🎬):** mark a scene as a cutscene and *Storyboard it*: its shots are drafted from the scene's text in a storyboard for the game's cutscenes, which shows how the player gets there. In Play, *Watch the cutscene* plays its animatic when you reach it, and the storyboard exports the cutscene sheet for the game engine.
- **Worlds (🌍):** a wiki of everything that is true in your story world — characters, places, peoples, factions, events, rules (magic, technology, law), languages, creatures, objects — shared by every project set in it. Each page has an info box for its kind (a faction has a leader, goals, allies and enemies; an event has a date, a place and who was there), an article with `[[links]]`, and **canon facts**: things that must stay true in every story. The world has a home page (counts, recent changes, *wanted pages* that are linked but not written), a **timeline** of its events, its own graph, and opens on its own (*New → Worlds*) as a separate editor.
  - A project **connects** one world (🌍 in the sidebar). Characters and locations in the catalog can be **based on** a world page: *Move to the world* moves what stays the same in every story — looks, personality, past; or a place's meaning and senses — and the project keeps what belongs to this story: wants, stakes, costumes, scenes, the actor. The catalog page shows the world part read-only with *Edit in the world*. A new character whose name is already in the world is linked by itself.
  - Canon facts are shown where you need them: on the catalog page, in the scene panel for the characters and place in the scene, and under a note that links the page.
  - A world is kept in the browser, saves as a `.scriptworld` file, syncs to `worlds/<name>/` on GitHub, and a saved project file carries a copy of its world so it opens anywhere. The newest version always wins.
- **Activity** (Home → *All activity*, or Ctrl+K): everything you edited, newest first, by day and time — scripts down to the scene, notes, boards and catalog pages. *Last edited* lists everything with how long ago you touched it, oldest first, to find what you have not looked at in a while. The sidebar shows it on hover too.
- **Ideas (💡):** press 💡 on any page (or Ctrl+Alt+I) and write or dictate (🎤, where the browser can) an idea. *For this project* keeps it with the project (💡 Ideas in the sidebar), to turn into a note later. *For any story* puts it in the **idea box**, which lives outside your projects and syncs by itself to `ideas/` on GitHub, so ideas from your phone are on your laptop. Start a new project from an idea, or copy it into the current one.
- **Pitch deck & lookbook** (Export, or Ctrl+K): slides built from the project — cover with a picture, logline and comps, synopsis, characters with their photos, the world, look & feel from the mood boards, why this story, the facts, and you. The **lookbook** is the picture-first version: every mood board, characters and locations with their photos. Choose the slides and cover, add a tagline and a few lines, and print or save as a landscape PDF.
- **Budget:** what the production would cost. Prices live in the Master Catalog (every actor, crew member, location, prop… has a Budget section with a price per shoot day, per week, one-off or per item). The budget multiplies them by the days each is needed: from the production schedule, or estimated from the script's pages. Add your own lines (catering, insurance, editing…), plus contingency and tax. It shows totals per group, per shoot day and per page, and exports to CSV or print.
- **Submission package** (Export, Home, or Ctrl+K): one page to prepare everything an agent, producer, contest or fund asks for. You fill in or check the logline, genre, comparable titles, a short synopsis, a longer synopsis (drafted from your scene synopses), the main characters, a short bio and a query letter. The letter is written from those fields and stays editable. Each part has a preview and a "before you send" checklist, and *Download package* makes one ZIP with the full script, sample pages, one-sheet, synopsis, character bios and query letter as PDFs. It's all saved in the project.
- **Review copy:** Export → *Review copy* makes one HTML file to send to a reader. They open it in any browser, select words, comment, and download a small comments file. Drop that file onto Scriptdesk and their comments appear in the script with their name.
- **Install it and work offline:** in Chrome or Edge use *Install app* (or the install icon in the address bar); on an iPhone or iPad use Share → Add to Home Screen. After the first visit it opens without an internet connection, and the installed app can open `.scriptdesk` files by double-clicking.
- **Touch:** on tablets and phones, press and hold anything you can drag (cards, strips, shots, documents), then move it. Buttons are bigger, and a ⇥ button does what Tab does in the script.
- **Examples:** New ▾ opens example projects: a short film with everything filled in (storyline, storyboard with sketch setups, beat board, schedule, budget, notes in folders, comments), a TV drama pilot, a sitcom, an audio play and a Fountain file.
- **Writing goals and sprint timer** (⏱ in the top bar): a daily word goal, target page count, sprint timer with optional scheduled breaks, a 14-day history and a streak. The history is saved in the project file.
- **Print or save as PDF**, with standard screenplay margins and page numbers.
- **Import** `.fountain`, `.fdx` (Final Draft) and `.celtx`. A `.celtx` import (from the old Celtx desktop app) brings in scripts, text documents, the full catalog (with photos and actor links), scene synopses, colours, breakdown tags, notes in the script (as comments), storyboards (with their pictures and camera setup sketches) and production schedules (shoot days, call times, scenes marked as shot, and call sheet details).
- **Export** `.fountain`, `.fdx` and formatted `.txt`.
- **Undo/redo for each document** and light/dark themes.

## Saving

- **Where your work is.** Everything is kept in this browser as you type. The top bar says where else it is: *On GitHub*, *Not on GitHub yet*, *Saved* (to a file) or *Only in this browser*. The page only warns you when you close it if your work is nowhere but this browser.
- **Once a project is on GitHub, ☁ is the main button** and Ctrl+S pushes; the Save button goes away. A project that is not on GitHub keeps **Save** (Ctrl+S), which writes a `.scriptdesk` file (JSON). In Chrome and Edge, Save writes straight back to the same file after the first save. Other browsers download a fresh copy each time.
- **Export → Project file (.scriptdesk)** (Ctrl+Shift+S) always writes a copy of the whole project: a backup, or to send to someone.
- **Open** (Ctrl+O) loads a project, or imports a script. You can also drag a file onto the window.
- **Sync with GitHub (☁):** keep projects in a private GitHub repository and continue on another device. *Push* makes one commit with only what changed; *Get the latest* loads it on the other device. **Changes from two devices are merged**: every document and catalog item is its own file, so if the laptop changed the script and the phone a note, both are kept without asking. Only when the same document or item changed on both devices does Scriptdesk ask which to keep — or keep both, the other as a copy, and *Open a project from GitHub* lists the projects in the repository. Each project is a folder: `project.json`, one JSON file per document in `documents/` and per catalog item in `catalog/`, every picture once in `images/`, and readable `.fountain` / `.md` copies in `readable/`. Scriptdesk warns before overwriting a newer version from another device, and checks for one when it opens or comes back to the front. Set it up with a fine-grained token that can only read and write that one repository (*Contents: Read and write*); the token stays in that browser and is only sent to api.github.com.
- The browser also keeps a working copy of the open project (in IndexedDB, which has room for storyboard pictures), so a refresh won't lose your work. That copy is **not a backup**. Save the file.

## Running it

Open `index.html` in a browser. No build step is needed.

To publish on GitHub Pages:

1. Push this folder to a GitHub repository.
2. In the repository, go to **Settings → Pages** and set **Source** to `Deploy from a branch`, branch `main`, folder `/ (root)`.
3. The site appears at `https://<user>.github.io/<repo>/`.

**After changing any file**, increase the `?v=` number on the `<link>` and `<script>` tags in `index.html` (for example `?v=21` to `?v=21`) and `VERSION` in `sw.js` to the same number. The new `VERSION` makes installed copies fetch the update. GitHub Pages lets browsers cache files for 10 minutes. Without a new number, a visitor can get the new page together with old cached scripts, and new buttons then silently do nothing.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Page layout |
| `css/app.css` | Application UI |
| `css/script.css` | Script page formatting (screen and print) |
| `js/formats.js` | Script types, elements, page estimates, helpers |
| `js/catalog.js` | Catalog categories, the form for each category, links between items |
| `js/sync.js` | GitHub sync: a project as a folder of files, push and pull through the GitHub API |
| `js/graph.js` | [[links]] and the Connections graph |
| `js/series.js` | Series bible: season board, character arcs, episodes, the bible |
| `js/branch.js` | Branching stories: map, conditions and effects, play mode, checks, Twine and Ink export |
| `js/world.js`, `js/world-ui.js` | Worlds: page types, the library on this device, linking the catalog, and the world editor |
| `js/discover.js` | The Discover question bank for characters, locations and items |
| `js/storyline.js` | Storyline chart: data, layout, script sync, SVG drawing |
| `js/paginate.js` | The page engine: exact pagination, (MORE)/(CONT'D), page breaks |
| `js/pdf.js` | PDF export and printed pages; locked scene numbers and revisions |
| `js/storyboard.js` | Storyboard: sequences, shots, shot types, script sync, drafting shots |
| `js/shots.js` | Coverage templates, the figure composer, the lined script, the viewfinder, on-set mode, animatic voices / guide track / video, cutscene sheets, the 180° check |
| `js/beatboard.js` | Beat board: story structures, scene and note cards |
| `js/sketch.js` | Sketch: top-down set plans with cameras, lights, actors and set pieces |
| `js/schedule.js` | Production schedule: strip board, calendar, one-line schedule, call sheets, `.ics` |
| `js/budget.js` | Budget: catalog prices × shoot days, own lines, contingency and tax |
| `js/timeline.js` | Timeline: story order vs. plot order, flashbacks, backstory events |
| `js/relations.js` | Relationship map that changes through the story |
| `js/moodboard.js` | Mood board: pictures, palettes, words, links |
| `js/locmap.js` | Location map (Leaflet + OpenStreetMap) with shoot-day routes |
| `js/review.js` | Review copy: the standalone HTML file readers comment in |
| `js/touch.js` | Press-and-hold dragging on touch screens |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installable app and offline copy |
| `examples/` | Example projects (rebuild them with `node tools/build-examples.js`) |
| `js/formats-io.js` | Fountain, Final Draft and Celtx import/export |
| `js/editor.js` | The script editor |
| `js/app.js` | Project, views, files, dialogs |
