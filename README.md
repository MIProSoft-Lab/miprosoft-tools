# MIProSoft tools

A collection of static web tools for the everyday tasks of the MIProSoft research group, published with
GitHub Pages. Each tool lives in its own folder and has no build step. All tools share the group's look and
feel (see below), which follows the [group website](https://github.com/MIProSoft-Lab/miprosoft-site).

| Tool | Folder | Description |
| --- | --- | --- |
| Banner editor | [`banner-editor/`](banner-editor/) | Banners and social media images for courses, events, news…: background photo + gradient + logo + text. |
| Journal explorer | [`journal-explorer/`](journal-explorer/) | Browse journals by topic and ranking, and find the ones that fit a paper best from its abstract. |

## Running locally

Any static server works, for example:

```sh
python3 -m http.server 8000 --bind 127.0.0.1   # only this computer: the folder can hold .env
# open http://localhost:8000/
```

(Opening the HTML files directly with `file://` may fail to load the logos into the canvas.)

## Publishing on GitHub Pages

The workflow in `.github/workflows/deploy.yml` publishes the tools on every push to `main` (it can also be
run by hand from the **Actions** tab). One-time setup:

1. Push the repository to GitHub.
2. In **Settings → Pages → Build and deployment**, set **Source** to **GitHub Actions**.
3. Push to `main`. The site will be at `https://<owner>.github.io/<repo>/`.

What the workflow does:

- **build**: copies the files the pages need into `_site/`, leaving out development material (original
  `.ai`/`.eps` logos, `sample/`, `scripts/` folders, Markdown files). It then runs `scripts/check_site.py`,
  which fails the run if a page links to a missing file or uses an absolute path (`/…`), which would break
  under `/<repo>/`. The list of published files is shown in the run's summary.
- **deploy**: publishes `_site/` to GitHub Pages, only from `main`.
- On pull requests it runs the build and checks, without publishing.
- Until Pages is set to "GitHub Actions", it skips publishing and says so in the run's summary.

To run the same check locally: `python3 scripts/check_site.py .`

## Look and feel

`assets/site.css` and `assets/site.js` hold everything the pages share, taken from the group website:

- the UIB visual identity: UIBsans (from `fonts/`), UIB blue `#0065bd`, the light blue tint, cards with a
  blue edge, headings with a short blue rule;
- the header (UIB top bar and the MIProSoft brand) and the black footer, added by `site.js`;
- light and dark themes, following the system or the toggle in the header. The choice is saved under the same
  key as the group website, so it carries over between both sites when they are served from the same domain.

## Adding a new tool

1. Create a folder, e.g. `my-tool/`, with its own `index.html` (and any CSS/JS/assets it needs).
2. In its `<head>`, link the shared files, then put the header where it goes:

   ```html
   <link rel="icon" type="image/png" href="../assets/logo.png">
   <link rel="stylesheet" href="../assets/site.css">
   <script src="../assets/site.js"></script>
   …
   <header data-site-header="compact"></header>   <!-- or data-site-header for the full header -->
   <footer data-site-footer></footer>             <!-- optional -->
   ```

   Use the CSS variables (`--accent`, `--tint`, `--rule`, `--muted`…) and the `.button` / `.button.secondary`
   classes so the tool works in both themes.
   For colour fields with a palette, also load `../assets/colour-picker.js` and call
   `ColourPicker.enhance(inputs, groups)` (see the comment at the top of that file).
3. Add a card for it in the root `index.html` and a row in the table above.

## Research group logos

`scripts/build_group_logo.py` extends the UIB logo with a group or institution name after
"Universitat / de les Illes Balears": a black separator line with the same spacing as the original, then
two lines of text (UIBsans Bold / Regular) sized and aligned to match the university name. It writes
full-colour, positive and negative SVGs to `logos/<slug>/` and doesn't modify the original logos.
With `--both-bold`, both lines are bold at the same size and together fill the height of the UIB text block
(this is how the MIPro / Soft logo is built).

```sh
pip install fonttools uharfbuzz
python3 scripts/build_group_logo.py "MIPro" "Soft" --slug mipro-soft --both-bold
```

## Group icon

`assets/logo.svg` is the MIProSoft icon (UIB-blue rounded square, white bar, "MIPro / Soft" in UIBsans Bold,
text as outlines). `assets/logo.png` is the same icon at 512×512, for places that need a bitmap (favicon
fallback, share previews). To change it, edit the settings at the top of `scripts/build_team_icon.py` and run:

```sh
python3 scripts/build_team_icon.py      # needs fonttools and uharfbuzz, like build_group_logo.py
```

Then export `assets/logo.svg` to a 512×512 PNG with a transparent background (any SVG editor or browser).

## Banner editor

- **Background image**: choose a file, drop it on the preview or paste it. Drag the preview to reposition it and scroll to zoom.
- **Gradient**: two colours with their own opacity, angle and blend mode. Presets come in groups: the original
  sample-banner gradients; combinations from the UIB secondary palette in the same style (two contrasting hues,
  e.g. Indigo → Ochre, Pine → Lime, Brown → Teal), so each kind of activity can have its own look; UIB blue with
  secondary colours; and two light presets for dark text. Every colour field
  opens a palette with the UIB institutional and secondary colours (name, Pantone and hex on hover), a field
  to type a hex code or RGB values, and a "Custom colour…" button for the browser's own picker. The colours, with their Pantone references, are listed
  at the top of `banner-editor/app.js` (source: the UIB visual identity manual, logo.uib.cat).
- **Logo**: choose the UIB logo or the UIB · MIPro Soft group logo (copies of `logos/mipro-soft/` live in
  `banner-editor/assets/logos/`). In *Auto* mode it checks how bright the area behind the logo is and picks the negative (white),
  positive (dark) or full-colour version. You can also choose one yourself.
- **Content**: label, title, subtitle, highlight (bold, e.g. dates) and details. Empty fields are left out. Use line breaks to control wrapping.
- **Badge**: optional round badge, e.g. "Matrícula oberta" or "Register now".
- **Export**: download the current size, or every preset size at once, as PNG or JPEG. Settings (not the image) are remembered in the browser.

Banner text uses UIBsans Bold, Regular and Light, loaded through `assets/site.css`.

The logos in `banner-editor/assets/logos/` are generated from the originals in `logos/`:

```sh
python3 banner-editor/scripts/convert_logos.py   # requires pdftocairo (brew install poppler)
```

## Journal explorer

A list of journals to search, filter and sort: by topic, research area, publisher, access, citations, JCR
category, quartile and impact factor. Paste the abstract of a paper (or take it from its PDF) and the list also says
how well each journal fits it. There is no server and no paid service: a small language model (`bge-small-en-v1.5`,
about 34 MB, downloaded once from Hugging Face) runs in the browser and turns the paper into a vector, so an
unpublished manuscript never leaves the computer.

- **Browsing**: click a topic on any journal to see the others that publish on it; with several topics, only journals
  with all of them are listed. Topics are the 12 each journal has published most, and areas their broader fields, both
  from OpenAlex. "JCR ranking" sorts by the position in the chosen category, or in the journal's best one.
- **Web of Science indexes**: with the JCR file loaded, every journal carries its indexes (SCIE, SSCI, AHCI or ESCI), and
  the filter lists those in any of the ones ticked, which the browser remembers. Journals in the emerging index (ESCI)
  have an impact factor and quartiles too, but do not count for accreditations.
- **How it ranks**: each journal is described by up to 50 of its articles from the last three years, grouped into
  up to 8 themes. The fit is half how close the paper is to the average of the journal, and half how close it is to
  the journal's nearest theme. "Fit" is relative: 100 is the closest journal for that paper, 0 an average one. The
  formula is in `journal-explorer/match.js`.
- **How well it works**: with 1,677 journals and 5,000 articles set aside, the journal where the article was really
  published came first 19% of the time, in the top 10 51% and in the top 20 62% (by chance, top 10 would be 0.6%).
  For software engineering journals, top 10 was also 51%. So use it for a shortlist, not as a verdict.
- **Page of each journal** (`journal.html?id=…`): documents, open access and citations by year, topics,
  keywords, most cited articles, the countries and institutions that publish in it, other rankings and similar
  journals, from OpenAlex. With the JCR file loaded, also the evolution of its impact factor and of its position in each
  category over ten years, the 5-year and self-citation-free impact factors, JCI, and a warning if Clarivate has
  suppressed it, put it on hold or removed it.
- **With a paper**, the list shows the 30 closest journals that pass the filters, which can then be sorted by any other
  criterion. Journals can be ignored, e.g. the one that has just rejected the paper.
- **Impact factors** are licensed Clarivate data and this repository is public, so they are not in it. The build
  writes them to `journal-explorer/private/jcr-metrics.json`, which git ignores: share that file within the group, and
  each member loads it once with "Load JCR file…". It is kept in that browser only.

### Updating the dataset

Needs Node 20.12 or later. Once a year is enough, in June or July, when Clarivate publishes the new JCR.

```sh
# .env at the root of the repo (ignored by git):
#   CLARIVATE_API_KEY=…   Web of Science Journals API
#   OPENALEX_API_KEY=…    free: https://openalex.org/settings/api
cd journal-explorer/scripts
npm ci
npm run clarivate -- --refresh   # journals of the JCR categories in config.json, and their indicators
npm run openalex -- --refresh    # recent articles, topics, activity and open metrics
npm run build                    # writes data/ and private/
npm run evaluate                 # optional: how often it finds the real journal of known papers
```

`journal-explorer/data/` is not in the repo: it is a file of the release
[`journal-data`](https://github.com/MIProSoft-Lab/miprosoft-tools/releases/tag/journal-data), which the deploy workflow
adds to the site. With the [GitHub CLI](https://cli.github.com), from `journal-explorer/scripts`:

```sh
npm run upload                   # replaces the data of the release with that of this computer
gh workflow run deploy.yml       # publishes the site with it: a new release file does not do it by itself
npm run download                 # in a new clone: gets the data, needed to open the explorer locally
```

Changes in the code that need new data: upload the data before merging them.

Everything downloaded is kept in `scripts/.cache/`. The first complete download takes about half an hour for each source, and can be
interrupted: run it again **without** `--refresh` to continue. It needs an OpenAlex key, as it makes about 9,000
requests and only about 1,000 a day are free without one.

`scripts/config.json` holds the JCR categories (the first ones are downloaded first), the number of articles and
themes, the years of JCR history, and ISSNs to `exclude`.

Publishers block automated visits to their aims and scope pages, so what describes a journal is what it publishes: its
recent articles, for the ranking, and its 12 most frequent topics in OpenAlex, shown on its card.
