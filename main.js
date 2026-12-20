require([
  "esri/Map",
  "esri/views/MapView",
  "esri/layers/FeatureLayer",
  "esri/layers/GroupLayer",
  "esri/widgets/LayerList",
  "esri/widgets/Legend",
  "esri/widgets/Expand",
  "esri/widgets/Search"
], function (Map, MapView, FeatureLayer, GroupLayer, LayerList, Legend, Expand, Search) {
 
  // ======================= Map & View =======================
  const map = new Map({ basemap: "dark-gray-vector" });
  const view = new MapView({
    container: "viewDiv",
    map,
    center: [-98.57, 39.82],
    zoom: 2,
    popup: {
      dockEnabled: true,
      dockOptions: { buttonEnabled: false, position: "top", breakpoint: { width: 600, height: 400 } }
    }
  });
 
  new Search({ view, container: "searchDiv" });
 
  // ======================= UI helpers =======================
  const $ = (id) => document.getElementById(id);
  const on = (id, evt, fn) => { const el = $(id); if (el) el.addEventListener(evt, fn); };
  const setDisplay = (id, value) => { const el = $(id); if (el) el.style.display = value; };
 
  // Splash screen
  on("startButton", "click", () => {
    $("splashScreen").classList.add("hidden");
    setTimeout(() => setDisplay("splashScreen", "none"), 500);
  });
  on("showSplashButton", "click", () => {
    $("splashScreen").classList.remove("hidden");
    setDisplay("splashScreen", "flex");
  });
 
  // Form modal
  function toggleForm() {
    const modal = $("formModal"), overlay = $("overlay");
    const opening = !modal.style.display || modal.style.display === "none";
    [modal, overlay].forEach((el) => el.classList.toggle("hidden", !opening));
    if (opening) {
      modal.style.display = overlay.style.display = "block";
    } else {
      setTimeout(() => { modal.style.display = overlay.style.display = "none"; }, 500);
    }
  }
  on("closeButton", "click", toggleForm);
  on("overlay", "click", toggleForm);
 
  // Disclaimer modal
  on("disclaimerButton", "click", () => setDisplay("disclaimerModal", "block"));
  on("closeDisclaimer", "click", () => setDisplay("disclaimerModal", "none"));
 
  // Accordions (first button doubles as the "More / Less" toggle)
  document.querySelectorAll(".accordion-button").forEach((button, index) => {
    button.addEventListener("click", () => {
      const content = button.closest(".accordion").querySelector(".accordion-content");
      const wasOpen = content.style.display === "block";
      content.style.display = wasOpen ? "none" : "block";
      button.classList.toggle("active", !wasOpen);
 
      if (index === 0) {
        const text = button.querySelector(".toggle-text");
        const icon = button.querySelector(".toggle-icon");
        if (text) text.textContent = wasOpen ? "More" : "Less";
        if (icon) icon.className = `fas ${wasOpen ? "fa-bars" : "fa-minus"} toggle-icon`;
      }
    });
  });
 
  // Click on map -> fill coordinate fields
  view.on("click", ({ mapPoint }) => {
    const lat = $("Latitude"), lon = $("Longitude");
    if (lat && lon) {
      lat.value = mapPoint.latitude.toFixed(6);
      lon.value = mapPoint.longitude.toFixed(6);
    }
  });
 
  // ======================= Layer factory helpers =======================
 
  // Popup: fields = [[fieldName, label, decimalPlaces?], ...]
  const popup = (title, fields) => ({
    title,
    content: [{
      type: "fields",
      fieldInfos: fields.map(([fieldName, label, places]) => ({
        fieldName,
        label,
        ...(places !== undefined && { format: { digitSeparator: true, places } })
      }))
    }]
  });
 
  // Color palettes (5-class, semi-transparent so the dark basemap shows through)
  const alpha = (colors) => colors.map((c) => [...c, 0.75]);
  const PALETTES = {
    purple: alpha([[242, 240, 247], [203, 201, 226], [158, 154, 200], [117, 107, 177], [84, 39, 143]]),
    heat:   alpha([[255, 255, 178], [254, 204, 92], [253, 141, 60], [240, 59, 32], [189, 0, 38]]),
    teal:   alpha([[237, 248, 251], [178, 226, 226], [102, 194, 164], [44, 162, 95], [0, 109, 44]]),
    pink:   alpha([[237, 248, 251], [179, 205, 227], [140, 150, 198], [136, 86, 167], [129, 15, 124]]),
    blue:   alpha([[255, 255, 204], [161, 218, 180], [65, 182, 196], [44, 127, 184], [37, 52, 148]])
  };
 
  const OUTLINE = { color: [255, 255, 255, 0.25], width: 0.4 };
  const fill = (color) => ({ type: "simple-fill", color, outline: OUTLINE });
 
  // Graduated color renderer driven by a numeric field
  const choropleth = (field, legendTitle, stops, palette) => ({
    type: "simple",
    symbol: fill([0, 0, 0, 0]),
    visualVariables: [{
      type: "color",
      field,
      legendOptions: { title: legendTitle },
      stops: stops.map((value, i) => ({ value, color: PALETTES[palette][i] }))
    }]
  });
 
  const flat = (color) => ({ type: "simple", symbol: fill(color) });
 
  /*
   * Layer factory.
   * Aggregation notes:
   *  - Every layer here is polygon data, which can't be clustered or binned
   *    (those only work on points). Instead, "scale bands" (minScale/maxScale)
   *    swap coarse -> fine detail (national -> state -> county -> tract) as the user zooms.
   *  - If you add a point layer, pass `reduction` (cluster or binning config)
   *    and it is applied automatically once the layer geometry type is known.
   *  - minScale/maxScale default to 0 (no limit), which also overrides any
   *    scale range saved on the service itself.
   */
  function makeLayer({ title, url, popupTemplate, renderer, where, minScale = 0, maxScale = 0,
                       visible = false, opacity = 0.85, reduction }) {
    const layer = new FeatureLayer({
      title, url, visible, opacity, minScale, maxScale, popupTemplate, renderer,
      definitionExpression: where,
      outFields: ["*"]
    });
    if (reduction) {
      layer.when(() => { if (layer.geometryType === "point") layer.featureReduction = reduction; });
    }
    return layer;
  }
 
  // Scale bands (larger number = more zoomed out)
  const BAND = {
    sviCounty: { minScale: 0,        maxScale: 2000000 },   // county shapes until ~1:2M
    sviTract:  { minScale: 2000000,  maxScale: 0 }          // then census tracts
  };

  // ---- Data source metadata ----
// Kept in one place so the notes, the "About this data" blocks, and any future
// UI (tooltips, print footer) all read from the same text.
const DATA_SOURCES = {
  lgbtq: {
    name: "Gender Identity and Sexual Orientation (ArcGIS Living Atlas)",
    program: "U.S. Census Bureau Household Pulse Survey",
    vintage: "Week 34 (July 21 – August 2, 2021)",
    url: "https://www.arcgis.com/home/item.html?id=802c2ff7625b4d5ca5273aa406f11824",
    summary: "Survey-based estimates of adults 18+, for states and for the 15 metro areas with the largest LGBTQIA+ populations.",
    about: [
      "This layer shows Household Pulse Survey data on gender identity and sexual orientation. Gender identity is the internal perception of gender — how one identifies based on alignment or non-alignment with cultural options for gender. This is a different concept than sex assigned at birth. Sexual orientation is the type of sexual attraction one has the capacity to feel for others, generally labeled based on the gender relationship between the person and the people they are attracted to. This is not the same as sexual behavior or preference.",
      "Data values are from Week 34 (July 21 – August 2, 2021), the first week that gender identity and sexual orientation questions were part of the Household Pulse Survey. Top 15 metros are based on total population and are the same 15 metros available for all Household Pulse Data Tables.",
      "Percent calculations exclude respondents who did not report their gender or sexual orientation from both numerator and denominator, consistent with the source methodology. As a result, percent shares may differ from those computed with a different denominator.",
      "Metro boundaries were built from 2019 TIGER county boundaries, merged and dissolved per the Metropolitan and Micropolitan Statistical Area Reference Files. Field aliases and long descriptions were prepared by the layer author; \"none of these\" and \"something else\" were generally modified to \"not listed.\"",
      "Note: the Census methodology pages for this survey are no longer available online. The Household Pulse Survey was among the programs affected by the removal of SOGI measures (per a UCLA report)."
    ]
  },
  svi: {
    name: "CDC/ATSDR Social Vulnerability Index 2022",
    program: "CDC/ATSDR",
    vintage: "2022 (ACS 2018–2022)",
    url: "https://www.arcgis.com/home/item.html?id=c514eddc6d584e85bc2f90be25305fc8",
    summary: "CDC/ATSDR SVI 2022. Percentile ranks run 0–1; higher means more socially vulnerable. State values average county scores weighted by population.",
    about: [
      "The CDC/ATSDR Social Vulnerability Index uses 16 U.S. Census Bureau American Community Survey (ACS) variables to determine the social vulnerability of every census tract. Tract-level SVI scores are rolled up to counties, and the dashboard rolls county scores up to states using population weights.",
      "Percentile ranks run 0–1. Higher values indicate greater social vulnerability. A rank of 0.75 means the area is at or above the 75th percentile — more vulnerable than 75% of areas.",
      "SVI is organized into four themes: (1) socioeconomic status, (2) household characteristics, (3) racial and ethnic minority status, and (4) housing type and transportation. An overall score combines all four.",
      "State values shown here are not published by CDC/ATSDR — they are computed by this dashboard as population-weighted means of county scores."
    ]
  }
};
 
  // ======================= LGBTQIA+ definitions =======================
  // LGBTQ fields (percent fields are already 0-100 values, e.g. national figure ~13.1)
  const lgbtqFields = [
    ["Total", "Total population (18+)", 0],
    ["Count_LGBTQAI", "LGBTQIA+ adults", 0],
    ["Pct_LGBTQAI", "Percent LGBTQIA+", 1],
    ["LGBTQ_Y", "Lesbian, gay, bisexual or transgender adults", 0],
    ["Pct_LGBTQ_Y", "Percent LGBT", 1],
    ["Gender_Trans", "Transgender adults", 0],
    ["Pct_Gender_Trans", "Percent transgender", 1],
    ["SexOr_G_or_L", "Gay or lesbian adults", 0],
    ["Pct_SexOr_G_or_L", "Percent gay/lesbian", 1],
    ["SexOr_Bi", "Bisexual adults", 0],
    ["Pct_SexOr_Bi", "Percent bisexual", 1]
  ];
  const LGBTQ_URL = "https://services1.arcgis.com/4yjifSiIG17X0gW4/ArcGIS/rest/services/Gender_Identity_and_Sexual_Orientation/FeatureServer/";
 
  // ======================= SVI definitions =======================
  // CDC/ATSDR SVI 2022. Layer 1 = counties, layer 2 = census tracts. Ranks are 0-1 percentiles
  // (higher = more vulnerable); missing data is stored as negative values, so we filter those out.
  const SVI_URL = "https://services3.arcgis.com/ZvidGQkLaDJxRSJ2/ArcGIS/rest/services/CDC_ATSDR_Social_Vulnerability_Index_2022_USA/FeatureServer/";
 
  const SVI_VIEWS = [
    {
      title: "Overall SVI", field: "RPL_THEMES",
      fields: [
        ["E_TOTPOP", "Population (ACS 2018-2022)", 0],
        ["RPL_THEMES", "Overall SVI percentile", 2],
        ["RPL_THEME1", "Theme 1: Socioeconomic status", 2],
        ["RPL_THEME2", "Theme 2: Household characteristics", 2],
        ["RPL_THEME3", "Theme 3: Racial & ethnic minority status", 2],
        ["RPL_THEME4", "Theme 4: Housing type & transportation", 2],
        ["F_TOTAL", "High-vulnerability flags (90th percentile)", 0]
      ]
    },
    {
      title: "Theme 1: Socioeconomic Status", field: "RPL_THEME1",
      fields: [
        ["E_TOTPOP", "Population (ACS 2018-2022)", 0],
        ["RPL_THEME1", "Theme 1 percentile", 2],
        ["EP_POV150", "% below 150% poverty", 1],
        ["EP_UNEMP", "Unemployment rate (%)", 1],
        ["EP_HBURD", "% housing cost-burdened (income < $75k)", 1],
        ["EP_NOHSDP", "% adults 25+ with no high school diploma", 1],
        ["EP_UNINSUR", "% uninsured", 1]
      ]
    },
    {
      title: "Theme 2: Household Characteristics", field: "RPL_THEME2",
      fields: [
        ["E_TOTPOP", "Population (ACS 2018-2022)", 0],
        ["RPL_THEME2", "Theme 2 percentile", 2],
        ["EP_AGE65", "% aged 65+", 1],
        ["EP_AGE17", "% aged 17 and under", 1],
        ["EP_DISABL", "% with a disability", 1],
        ["EP_SNGPNT", "% single-parent households", 1],
        ["EP_LIMENG", "% limited English proficiency", 1]
      ]
    },
    {
      title: "Theme 3: Racial & Ethnic Minority Status", field: "RPL_THEME3",
      fields: [
        ["E_TOTPOP", "Population (ACS 2018-2022)", 0],
        ["RPL_THEME3", "Theme 3 percentile", 2],
        ["EP_MINRTY", "% minority", 1],
        ["EP_HISP", "% Hispanic or Latino", 1],
        ["EP_AFAM", "% Black / African American", 1],
        ["EP_ASIAN", "% Asian", 1],
        ["EP_AIAN", "% American Indian / Alaska Native", 1]
      ]
    },
    {
      title: "Theme 4: Housing Type & Transportation", field: "RPL_THEME4",
      fields: [
        ["E_TOTPOP", "Population (ACS 2018-2022)", 0],
        ["RPL_THEME4", "Theme 4 percentile", 2],
        ["EP_MUNIT", "% housing in 10+ unit structures", 1],
        ["EP_MOBILE", "% mobile homes", 1],
        ["EP_CROWD", "% crowded housing", 1],
        ["EP_NOVEH", "% households with no vehicle", 1],
        ["EP_GROUPQ", "% in group quarters", 1]
      ]
    }
  ];
 
  // One selectable SVI view = a county layer + a tract layer sharing renderer and popup fields
  function sviView({ title, field, fields }) {
    const shared = {
      renderer: choropleth(field, `${title} (percentile rank)`, [0, 0.25, 0.5, 0.75, 1], "blue"),
      where: `${field} >= 0`,
      visible: true      // child visibility follows the group (see "inherited" below)
    };
    return new GroupLayer({
      title,
      visible: false,
      visibilityMode: "inherited",
      layers: [
        makeLayer({ ...shared, title: `${title} - Tract`, url: SVI_URL + "2",
                    popupTemplate: popup("{LOCATION}", fields), ...BAND.sviTract }),
        makeLayer({ ...shared, title: `${title} - County`, url: SVI_URL + "1",
                    popupTemplate: popup("{COUNTY}, {STATE}", fields), ...BAND.sviCounty })
      ]
    });
  }
 
  // ======================= Layers =======================
  // Order matters: later entries draw on top and appear first in the layer list.
  // Primary (LGBTQ) is last so it sits on top; secondary (SVI) is just below it.
 
  // ---- Secondary focus: SVI explorer (pick one view at a time; off until the user turns one on) ----
  const START_WITH_SVI = false;   // set true to open with Overall SVI switched on
 
  const sviGroup = new GroupLayer({
    title: "Social Vulnerability (SVI) Explorer",
    visibilityMode: "exclusive",  // radio-button behavior: only one SVI view at a time
    layers: SVI_VIEWS.map(sviView).reverse()  // reversed so "Overall SVI" is first in the list
  });
  if (START_WITH_SVI) sviGroup.layers.find((g) => g.title === "Overall SVI").visible = true;
 
  // ---- Primary focus: LGBTQIA+ explorer (on by default) ----
  // Layer 1 = states. Percent values are 0-100 (national figure ~13.1), so the ramp is centered there.
  // Kept in a variable so the dashboard can recolor and query it.
  const lgbtqPctLayer = makeLayer({
    title: "LGBTQIA+ Adults - Percent by State",
    url: LGBTQ_URL + "1",
    popupTemplate: popup("LGBTQIA+ Adults: {NAME}", lgbtqFields),
    renderer: choropleth("Pct_LGBTQAI", "% of adults LGBTQIA+", [9.1, 11.1, 13.1, 15.1, 17.1], "pink"),
    visible: true,
    opacity: 0.8
  });
 
  const lgbtqGroup = new GroupLayer({
    title: "LGBTQIA+ Explorer",
    visible: true,
    layers: [
      lgbtqPctLayer,
      // Proportional bubbles at each state's centroid, sized by number of LGBTQIA+ adults
      makeLayer({
        title: "LGBTQIA+ Adults - Count by State",
        url: LGBTQ_URL + "1",
        popupTemplate: popup("LGBTQIA+ Adults: {NAME}", lgbtqFields),
        renderer: {
          type: "simple",
          symbol: {
            type: "simple-marker",
            style: "circle",
            color: [255, 255, 255, 0.2],
            outline: { color: [255, 255, 255, 0.85], width: 0.75 },
            size: 12
          },
          visualVariables: [{
            type: "size",
            field: "Count_LGBTQAI",
            legendOptions: { title: "LGBTQIA+ adults" },
            minDataValue: 35000,
            maxDataValue: 4000000,
            minSize: 8,
            maxSize: 44
          }]
        },
        visible: true,
        opacity: 1
      }),
      // Layer 2 = top 15 metros
      makeLayer({
        title: "Top 15 Metros - LGBTQIA+ Adult Populations",
        url: LGBTQ_URL + "2",
        popupTemplate: popup("Top LGBTQIA+ Metro: {Name}", [["Name", "Metro area"], ...lgbtqFields]),
        renderer: {
          type: "simple",
          symbol: {
            type: "simple-fill",
            color: [255, 215, 0, 0.35],
            outline: { color: [255, 215, 0, 0.9], width: 1.2 }
          }
        },
        visible: true
      })
    ]
  });
 
  map.addMany([sviGroup, lgbtqGroup]);
 
  // ======================= Layer list =======================
  const layerListDiv = document.createElement("div");
  layerListDiv.style.display = "none";
 
  new LayerList({
    view,
    container: layerListDiv,
    listItemCreatedFunction: ({ item }) => {
      // Legends on real layers; the two explorer groups start expanded
      if (item.layer.type !== "group") item.panel = { content: "legend", open: false };
      if (item.layer === lgbtqGroup || item.layer === sviGroup) item.open = true;
    }
  });
  view.ui.add(layerListDiv, "top-right");
 
  const toggleBtn = document.createElement("button");
  toggleBtn.textContent = "Map Layers";
  Object.assign(toggleBtn.style, {
    padding: "10px", backgroundColor: "#6c4aad", color: "white",
    border: "none", cursor: "pointer", borderRadius: "4px", margin: "5px"
  });
  toggleBtn.addEventListener("click", () => {
    const hidden = layerListDiv.style.display === "none";
    layerListDiv.style.display = hidden ? "block" : "none";
    toggleBtn.textContent = hidden ? "Hide List" : "Map Layers";
  });
  view.ui.add(toggleBtn, "top-right");
 
  // ======================= Legend =======================
  // Shows only layers that are currently visible and in scale range, so it
  // updates as users switch SVI views or zoom between county and tract detail.
  const legend = new Legend({ view, style: "classic" });
 
  const legendExpand = new Expand({
    view,
    content: legend,
    mode: "floating",       // stops Esri turning it into a full-width drawer on narrow screens
    expandIcon: "legend",
    expandTooltip: "Legend",
    expanded: window.innerWidth > 768   // open on desktop, collapsed on phones/tablets
  });
  view.ui.add(legendExpand, "bottom-left");
 
  // =====================================================================
  // ======================= DASHBOARD ===================================
  // =====================================================================
  // Self-contained: builds its own panel and draws its own charts (no extra HTML or chart library).
  // Three tabs: LGBTQIA+ (state level), SVI (county level, rolled up to states), Compare (both).
  // Everything is linked: pick a state in a list, a chart, or on the map and every tab follows.
 
  const mainEl = document.querySelector("main") || $("viewDiv").parentElement;
  const DASH_OPEN_AT_START = true;     // set false to start with the dashboard closed
  const lgbtqMetroLayer = lgbtqGroup.layers.find((l) => /^Top 15 Metros/.test(l.title));
  const lgbtqBubbleLayer = lgbtqGroup.layers.find((l) => /Count by State/.test(l.title));
 
  const SVI_FIELDS = ["RPL_THEMES", "RPL_THEME1", "RPL_THEME2", "RPL_THEME3", "RPL_THEME4"];
  const SVI_NAMES = {
    RPL_THEMES: "Overall SVI",
    RPL_THEME1: "Socioeconomic status",
    RPL_THEME2: "Household characteristics",
    RPL_THEME3: "Racial & ethnic minority status",
    RPL_THEME4: "Housing type & transportation"
  };
  // Every measure in the source dataset (Gender Identity and Sexual Orientation, layer 1).
  //  pct = the dataset's own percent field (null when it has none; then count / total adults is used)
  //  num = the count field(s) that make up the measure
  const LGBTQ_METRICS = [
    { id: "lgbtqai",    group: "Overall",             label: "LGBTQIA+ adults",                              pct: "Pct_LGBTQAI",      num: ["Count_LGBTQAI"] },
    { id: "lgbt",       group: "Overall",             label: "LGBT adults (lesbian, gay, bisexual or transgender)", pct: "Pct_LGBTQ_Y", num: ["LGBTQ_Y"] },
    { id: "lgbtq_oth",  group: "Overall",             label: "adults with a gender or orientation not listed", pct: "Pct_LGBTQ_O",    num: ["LGBTQ_O"] },
    { id: "non_lgbt",   group: "Overall",             label: "adults who are not LGBT",                      pct: "Pct_LGBTQ_N",      num: ["LGBTQ_N"] },
    { id: "lgbtq_dnr",  group: "Overall",             label: "adults who didn't report gender or orientation", pct: "Pct_LGBTQ_DNR", num: ["LGBTQ_DNR"] },
    { id: "cis",        group: "Gender identity",     label: "cisgender adults",                             pct: "Pct_Gender_Cis",   num: ["Gender_CisM", "Gender_CisF"] },
    { id: "cis_m",      group: "Gender identity",     label: "cisgender men",                                pct: null,               num: ["Gender_CisM"] },
    { id: "cis_f",      group: "Gender identity",     label: "cisgender women",                              pct: null,               num: ["Gender_CisF"] },
    { id: "trans",      group: "Gender identity",     label: "transgender adults",                           pct: "Pct_Gender_Trans", num: ["Gender_Trans"] },
    { id: "gender_not", group: "Gender identity",     label: "adults whose gender isn't listed",             pct: "Pct_Gender_NOT",   num: ["Gender_NOT"] },
    { id: "gender_dnr", group: "Gender identity",     label: "adults who didn't report a gender",            pct: "Pct_Gender_DNR",   num: ["Gender_DNR"] },
    { id: "gl",         group: "Sexual orientation",  label: "gay or lesbian adults",                        pct: "Pct_SexOr_G_or_L", num: ["SexOr_G_or_L"] },
    { id: "bi",         group: "Sexual orientation",  label: "bisexual adults",                              pct: "Pct_SexOr_Bi",     num: ["SexOr_Bi"] },
    { id: "straight",   group: "Sexual orientation",  label: "straight adults",                              pct: "Pct_SexOr_St",     num: ["SexOr_St"] },
    { id: "so_not",     group: "Sexual orientation",  label: "adults whose orientation isn't listed",        pct: "Pct_SexOr_SE",     num: ["SexOr_SE"] },
    { id: "so_idk",     group: "Sexual orientation",  label: "adults who don't know their orientation",      pct: "Pct_SexOr_IDK",    num: ["SexOr_IDK"] },
    { id: "so_dnr",     group: "Sexual orientation",  label: "adults who didn't report an orientation",      pct: "Pct_SexOr_DNR",    num: ["SexOr_DNR"] },
    { id: "birth_m",    group: "Sex assigned at birth", label: "adults assigned male at birth",              pct: null,               num: ["SexAsgndAtBirth_M"] },
    { id: "birth_f",    group: "Sex assigned at birth", label: "adults assigned female at birth",            pct: null,               num: ["SexAsgndAtBirth_F"] }
  ];
  // Groups whose parts add up to (about) all adults get a stacked composition bar in the cards
  const COMPOSITION = {
    "Overall":               ["non_lgbt", "lgbt", "lgbtq_oth", "lgbtq_dnr"],
    "Gender identity":       ["cis_m", "cis_f", "trans", "gender_not", "gender_dnr"],
    "Sexual orientation":    ["straight", "gl", "bi", "so_not", "so_idk", "so_dnr"],
    "Sex assigned at birth": ["birth_m", "birth_f"]
  };
  const LGBTQ_FIELDS = [...new Set(["Total", ...LGBTQ_METRICS.flatMap((m) => [...m.num, ...(m.pct ? [m.pct] : [])])])];
 
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const sumNum = (row, m) => m.num.reduce((s, f) => s + (Number(row[f]) || 0), 0);
  // value of a measure for one row: "pct" = percent of adults, "count" = number of adults
  const mval = (row, m, mode) => mode === "count" ? sumNum(row, m)
    : m.pct ? Number(row[m.pct])
    : (Number(row.Total) > 0 ? (sumNum(row, m) / Number(row.Total)) * 100 : NaN);
  const mlabel = (m, mode) => (mode === "count" ? `Number of ${m.label}` : `% ${m.label}`);
  const fmtVal = (mode, v) => (mode === "pct" ? `${num(v, 1)}%` : num(v));
  // How the map reads a measure: a real field when one exists, otherwise an Arcade expression
  const accessor = (m, mode, title) => {
    const sum = m.num.map((f) => `$feature.${f}`).join(" + ");
    if (mode === "count") return m.num.length === 1 ? { field: m.num[0] } : { valueExpression: sum, valueExpressionTitle: title };
    if (m.pct) return { field: m.pct };
    return { valueExpression: `(${sum}) / $feature.Total * 100`, valueExpressionTitle: title };
  };
 
  const dash = {
    tab: "lgbtq",
    state: null,          // selected state name (shared by every tab)
    clicked: null,        // attributes of a clicked SVI county/tract
    metric: LGBTQ_METRICS[0],
    measure: "pct",      // "pct" or "count"
    theme: "RPL_THEMES",
    minSvi: 0,
    cmpX: LGBTQ_METRICS[0],
    cmpY: "RPL_THEMES",
    nameField: "NAME",
    lgbtq: [], lgbtqNat: null,
    metro: null,                       // selected metro name
    metros: [], metrosReady: false, metroName: "Name",
    counties: [], states: {}, sviNat: null,
    loaded: null
  };
  const INITIAL_VIEW = { center: [-98.57, 39.82], zoom: 2 };
 
  // ---------- small helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, d = 0) => Number.isFinite(v)
    ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : "–";
  const quantile = (sorted, p) => {
    const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  };
  const pearson = (pts) => {
    const n = pts.length;
    if (n < 3) return NaN;
    const mx = pts.reduce((s, p) => s + p.x, 0) / n, my = pts.reduce((s, p) => s + p.y, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    pts.forEach((p) => { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; });
    return sxy / Math.sqrt(sxx * syy);
  };
  const kpi = (value, label) =>
    `<div class="dash-kpi"><span class="dash-kpi-val">${esc(value)}</span><span class="dash-kpi-label">${esc(label)}</span></div>`;
  const loadingHtml = (msg = "Loading data…") => `<p class="dash-hint">${msg}</p>`;
 
  // ---------- panel markup ----------
  const metricOptions = [...new Set(LGBTQ_METRICS.map((m) => m.group))].map((g) =>
    `<optgroup label="${esc(g)}">` +
    LGBTQ_METRICS.filter((m) => m.group === g).map((m) => `<option value="${m.id}">${esc(cap(m.label))}</option>`).join("") +
    "</optgroup>").join("");
  const themeOptions = SVI_FIELDS.map((f) => `<option value="${f}">${SVI_NAMES[f]}</option>`).join("");
 
  const panel = document.createElement("aside");
  panel.id = "dashPanel";
  panel.className = "dash-panel";
  panel.setAttribute("aria-label", "Data dashboard");
  panel.innerHTML = `
    <div class="dash-head">
      <div class="dash-tabs" role="tablist">
        <button type="button" role="tab" data-tab="lgbtq" aria-selected="true">LGBTQIA+</button>
        <button type="button" role="tab" data-tab="svi" aria-selected="false">SVI</button>
        <button type="button" role="tab" data-tab="compare" aria-selected="false">Compare</button>
      </div>
      <button type="button" id="dashReset" class="dash-close dash-reset" aria-label="Reset dashboard" title="Reset dashboard">&#8635;</button>
      <button type="button" id="dashClose" class="dash-close" aria-label="Close dashboard">&times;</button>
    </div>
    <div class="dash-body">
 
      <section class="dash-sec" data-sec="lgbtq">
        <label class="dash-label" for="dashLgbtqMetric">Explore a measure <span class="dash-sub">(colors the map)</span></label>
        <select id="dashLgbtqMetric" class="dash-select">${metricOptions}</select>
        <label class="dash-label" for="dashLgbtqMeasure">Show as</label>
        <select id="dashLgbtqMeasure" class="dash-select">
          <option value="pct">Percent of adults</option>
          <option value="count">Number of adults</option>
        </select>
        <div id="dashLgbtqKpis" class="dash-kpis"></div>
        <h4>States ranked <small id="dashStateNote">tap a state to zoom</small></h4>
        <div id="dashLgbtqRank" class="dash-rank"></div>
        <div id="dashLgbtqCard"></div>
 
        <h4>Top 15 metro areas <small id="dashMetroNote">tap a metro to zoom</small></h4>
        <div id="dashMetroKpis" class="dash-kpis"></div>
        <div id="dashMetroRank" class="dash-rank"></div>
        <div id="dashMetroCard"></div>

<details class="dash-fields dash-about">
  <summary>About the LGBTQIA+ data</summary>
  <div class="dash-about-body">
    ${DATA_SOURCES.lgbtq.about.map((p) => `<p>${esc(p)}</p>`).join("")}
    <p><a href="${esc(DATA_SOURCES.lgbtq.url)}" target="_blank" rel="noopener">Open the source item in ArcGIS Online →</a></p>
  </div>
</details>


 
<p class="dash-note">
  ${esc(DATA_SOURCES.lgbtq.summary)}
  <strong>Vintage:</strong> ${esc(DATA_SOURCES.lgbtq.vintage)}.
  <a href="${esc(DATA_SOURCES.lgbtq.url)}" target="_blank" rel="noopener">View source item</a>.
</p>      </section>
 
      <section class="dash-sec" data-sec="svi" hidden>
        <label class="dash-label" for="dashSviTheme">Theme shown on the map</label>
        <select id="dashSviTheme" class="dash-select">${themeOptions}</select>
        <label class="dash-label" for="dashSviMin">Show only areas at or above <output id="dashSviMinVal">0.00</output></label>
        <input id="dashSviMin" class="dash-range" type="range" min="0" max="0.95" step="0.05" value="0">
        <div id="dashSviKpis" class="dash-kpis"></div>
        <h4>Counties by score <small>tap a bar to set the filter</small></h4>
        <div id="dashSviHist"></div>
        <h4>States, population-weighted <small>tap to zoom</small></h4>
        <div id="dashSviRank" class="dash-rank"></div>
        <div id="dashSviCard"></div>

<details class="dash-fields dash-about">
  <summary>About the SVI data</summary>
  <div class="dash-about-body">
    ${DATA_SOURCES.svi.about.map((p) => `<p>${esc(p)}</p>`).join("")}
    <p><a href="${esc(DATA_SOURCES.svi.url)}" target="_blank" rel="noopener">Open the source item in ArcGIS Online →</a></p>
  </div>
</details>
<p class="dash-note">
  ${esc(DATA_SOURCES.svi.summary)}
  <a href="${esc(DATA_SOURCES.svi.url)}" target="_blank" rel="noopener">View source item</a>.
</p>      </section>
 
      <section class="dash-sec" data-sec="compare" hidden>
        <div class="dash-two">
          <label class="dash-label">X: LGBTQIA+ measure (% of adults)
            <select id="dashCmpX" class="dash-select">${metricOptions}</select></label>
          <label class="dash-label">Y: SVI theme
            <select id="dashCmpY" class="dash-select">${themeOptions}</select></label>
        </div>
        <div id="dashCmpStats" class="dash-kpis"></div>
        <div id="dashCmpPlot"></div>
        <div id="dashCmpCard"></div>
        <p class="dash-note">
          Each dot is a state. A correlation describes a pattern across states, not a cause.
          X is <a href="${esc(DATA_SOURCES.lgbtq.url)}" target="_blank" rel="noopener">Household Pulse Survey Week 34 (2021)</a>;
          Y is a population-weighted rollup of <a href="${esc(DATA_SOURCES.svi.url)}" target="_blank" rel="noopener">CDC/ATSDR SVI 2022</a> county scores.
          The two datasets come from different programs, different years, and different geographies — treat cross-dataset comparisons as descriptive only.
        </p>
      </section>
    </div>`;
  mainEl.appendChild(panel);


 
  const dashBtn = document.createElement("button");
  dashBtn.type = "button";
  dashBtn.className = "dash-toggle";
  dashBtn.setAttribute("aria-expanded", "false");
  dashBtn.innerHTML = '<i class="fas fa-chart-bar"></i><span>Dashboard</span>';
  view.ui.add(dashBtn, { position: "top-right", index: 0 });   // right side, above Map Layers
 
  // ---------- chart builders ----------
  function barList(el, rows, selected, color, attr = "state") {
    const max = Math.max(...rows.map((r) => r.value), 0) || 1;
    el.innerHTML = rows.map((r) => `
      <button type="button" class="dash-row${r.key === selected ? " selected" : ""}" data-${attr}="${esc(r.key)}" title="${esc(r.title || r.label)}">
        <span class="dash-row-label">${esc(r.label)}</span>
        <span class="dash-row-track"><span class="dash-row-fill ${color}" style="width:${Math.max(2, (r.value / max) * 100)}%"></span></span>
        <span class="dash-row-val">${esc(r.text)}</span>
      </button>`).join("");
    const sel = el.querySelector(".selected");     // keep the selected row visible inside the list
    if (sel && (sel.offsetTop < el.scrollTop || sel.offsetTop + sel.offsetHeight > el.scrollTop + el.clientHeight)) {
      el.scrollTop = sel.offsetTop - el.clientHeight / 2 + sel.offsetHeight / 2;
    }
  }
 
  function histogramSvg(values, min) {
    const bins = new Array(10).fill(0);
    values.forEach((v) => { bins[Math.min(9, Math.max(0, Math.floor(v * 10)))]++; });
    const maxCount = Math.max(...bins, 1);
    const W = 320, H = 120, base = 100, bw = 28;
    const bars = bins.map((c, i) => {
      const h = Math.max(1, (c / maxCount) * (base - 8));
      const active = (i + 1) / 10 > min + 1e-9;
      return `<rect class="dash-bin${active ? " on" : ""}" data-bin="${i}" x="${i * (bw + 2) + 6}" y="${base - h}" width="${bw}" height="${h}" rx="2">
                <title>${(i / 10).toFixed(1)}–${((i + 1) / 10).toFixed(1)}: ${num(c)} counties</title></rect>`;
    }).join("");
    return `<svg class="dash-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Distribution of county scores">
      ${bars}
      <line x1="4" x2="${W - 4}" y1="${base}" y2="${base}" class="dash-axis"/>
      <text x="6" y="${H - 4}" class="dash-tick">0</text>
      <text x="${W / 2}" y="${H - 4}" class="dash-tick" text-anchor="middle">0.5</text>
      <text x="${W - 6}" y="${H - 4}" class="dash-tick" text-anchor="end">1</text></svg>`;
  }
 
  function scatterSvg(pts, xLabel, yLabel, selected) {
    const W = 320, H = 260, m = { l: 44, r: 10, t: 10, b: 40 };
    const pad = (lo, hi) => { const d = (hi - lo) || 1; return [lo - d * 0.05, hi + d * 0.05]; };
    const [x0, x1] = pad(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)));
    const [y0, y1] = pad(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)));
    const sx = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
    const sy = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
    const dx = (x1 - x0) > 50 ? 0 : (x1 - x0) > 5 ? 1 : 2;
    let grid = "";
    for (let i = 0; i <= 4; i++) {
      const xv = x0 + ((x1 - x0) * i) / 4, yv = y0 + ((y1 - y0) * i) / 4;
      grid += `<line x1="${sx(xv)}" x2="${sx(xv)}" y1="${m.t}" y2="${H - m.b}" class="dash-grid"/>
               <line x1="${m.l}" x2="${W - m.r}" y1="${sy(yv)}" y2="${sy(yv)}" class="dash-grid"/>
               <text x="${sx(xv)}" y="${H - m.b + 14}" class="dash-tick" text-anchor="middle">${num(xv, dx)}</text>
               <text x="${m.l - 5}" y="${sy(yv) + 3}" class="dash-tick" text-anchor="end">${num(yv, 2)}</text>`;
    }
    const dots = [...pts].sort((a, b) => (a.key === selected) - (b.key === selected)).map((p) =>
      `<circle class="dash-dot${p.key === selected ? " sel" : ""}" data-state="${esc(p.key)}" cx="${sx(p.x)}" cy="${sy(p.y)}" r="${p.key === selected ? 6 : 4.5}">
         <title>${esc(p.key)}: ${num(p.x, 1)} / ${num(p.y, 2)}</title></circle>`).join("");
    return `<svg class="dash-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(yLabel)} versus ${esc(xLabel)} by state">
      ${grid}${dots}
      <text x="${(W + m.l) / 2}" y="${H - 6}" class="dash-axis-label" text-anchor="middle">${esc(xLabel)}</text>
      <text transform="translate(11 ${(H - m.b) / 2}) rotate(-90)" class="dash-axis-label" text-anchor="middle">${esc(yLabel)}</text></svg>`;
  }
 
  // ---------- data loading (once, on first open) ----------
  function ensureData() {
    if (dash.loaded) return dash.loaded;
    dash.loaded = (async () => {
      // LGBTQ states
      await lgbtqPctLayer.load();
      dash.nameField = ["NAME", "STATE_NAME", "State"].find((n) => lgbtqPctLayer.fields.some((f) => f.name === n)) || "NAME";
      const lr = await lgbtqPctLayer.queryFeatures({
        where: "1=1", outFields: [dash.nameField, ...LGBTQ_FIELDS], returnGeometry: false
      });
      dash.lgbtq = lr.features.map((f) => ({ ...f.attributes, name: String(f.attributes[dash.nameField]).trim() }));
      dash.lgbtqNat = {};
      ["Total", ...new Set(LGBTQ_METRICS.flatMap((m) => m.num))].forEach((k) => {
        dash.lgbtqNat[k] = dash.lgbtq.reduce((s, r) => s + (Number(r[k]) || 0), 0);
      });
 
      // Top 15 metros (a failure here shouldn't break the rest of the dashboard)
      try {
        await lgbtqMetroLayer.load();
        dash.metroName = ["Name", "NAME"].find((n) => lgbtqMetroLayer.fields.some((f) => f.name === n)) || "Name";
        const mr = await lgbtqMetroLayer.queryFeatures({
          where: "1=1", outFields: [dash.metroName, ...LGBTQ_FIELDS], returnGeometry: false
        });
        dash.metros = mr.features.map((f) => ({ ...f.attributes, name: String(f.attributes[dash.metroName]).trim() }));
      } catch (e) {
        console.warn("Metro data failed", e);
        dash.metros = [];
      }
      dash.metrosReady = true;
 
      // SVI counties (data only; not added to the map), paged
      const svi = new FeatureLayer({ url: SVI_URL + "1" });
      await svi.load();
      const fields = ["STATE", "COUNTY", "E_TOTPOP", ...SVI_FIELDS];
      const where = SVI_FIELDS.map((f) => `${f} >= 0`).join(" AND ") + " AND E_TOTPOP > 0";
      const rows = [];
      for (let start = 0, guard = 0; guard < 10; guard++) {
        const r = await svi.queryFeatures({
          where, outFields: fields, returnGeometry: false,
          orderByFields: [svi.objectIdField], start, num: 2000
        });
        rows.push(...r.features.map((f) => f.attributes));
        if (!r.exceededTransferLimit || !r.features.length) break;
        start += r.features.length;
      }
      dash.counties = rows;
 
      // roll counties up to states (population-weighted means)
      const agg = {};
      const nat = { pop: 0 };
      SVI_FIELDS.forEach((f) => { nat[f] = 0; });
      rows.forEach((r) => {
        const k = String(r.STATE).trim();
        const a = agg[k] || (agg[k] = { name: k, pop: 0, n: 0 });
        a.pop += r.E_TOTPOP; a.n++; nat.pop += r.E_TOTPOP;
        SVI_FIELDS.forEach((f) => { a[f] = (a[f] || 0) + r[f] * r.E_TOTPOP; nat[f] += r[f] * r.E_TOTPOP; });
      });
      Object.values(agg).forEach((a) => SVI_FIELDS.forEach((f) => { a[f] /= a.pop; }));
      SVI_FIELDS.forEach((f) => { nat[f] /= nat.pop; });
      dash.states = agg;
      dash.sviNat = nat;
    })();
    dash.loaded.catch((err) => {
      console.warn("Dashboard data failed", err);
      ["dashLgbtqKpis", "dashSviKpis", "dashCmpStats"].forEach((id) => {
        $(id).innerHTML = loadingHtml("Couldn't load the data. Check your connection and reopen the dashboard.");
      });
      dash.loaded = null;
    });
    return dash.loaded;
  }
 
  // ---------- map recoloring: any LGBTQ measure ----------
  const BUBBLE_SYMBOL = {
    type: "simple-marker", style: "circle", color: [255, 255, 255, 0.2],
    outline: { color: [255, 255, 255, 0.85], width: 0.75 }, size: 12
  };
  function applyLgbtqRenderer() {
    const m = dash.metric, mode = dash.measure;
    const vals = dash.lgbtq.map((r) => mval(r, m, mode)).filter(Number.isFinite).sort((a, b) => a - b);
    if (vals.length < 5) return;
    const stops = [0, 0.25, 0.5, 0.75, 1].map((p) => quantile(vals, p));
    for (let i = 1; i < stops.length; i++) if (stops[i] <= stops[i - 1]) stops[i] = stops[i - 1] + 1e-6;
 
    // fill = the chosen measure
    const label = mlabel(m, mode);
    lgbtqPctLayer.renderer = {
      type: "simple",
      symbol: fill([0, 0, 0, 0]),
      visualVariables: [{
        type: "color", ...accessor(m, mode, label), legendOptions: { title: label },
        stops: stops.map((value, i) => ({ value, color: PALETTES.pink[i] }))
      }]
    };
    lgbtqPctLayer.title = `${label} by State`;
 
    // bubbles = number of adults in the chosen measure
    const counts = dash.lgbtq.map((r) => sumNum(r, m)).sort((a, b) => a - b);
    const countLabel = mlabel(m, "count");
    lgbtqBubbleLayer.renderer = {
      type: "simple",
      symbol: BUBBLE_SYMBOL,
      visualVariables: [{
        type: "size", ...accessor(m, "count", countLabel), legendOptions: { title: countLabel },
        minDataValue: counts[0], maxDataValue: Math.max(counts[counts.length - 1], counts[0] + 1),
        minSize: 8, maxSize: 44
      }]
    };
    lgbtqBubbleLayer.title = `${countLabel} by State`;
  }
 
  // ---------- map filtering: SVI minimum ----------
  function applySviFilter() {
    sviGroup.layers.forEach((g) => {
      const v = SVI_VIEWS.find((x) => x.title === g.title);
      if (!v) return;
      g.layers.forEach((l) => { l.definitionExpression = `${v.field} >= ${dash.minSvi}`; });
    });
  }
  let filterTimer;
  const applySviFilterSoon = () => { clearTimeout(filterTimer); filterTimer = setTimeout(applySviFilter, 200); };
 
function syncMap() {
  if (dash.tab === "svi") {
    const title = SVI_VIEWS.find((v) => v.field === dash.theme).title;
    lgbtqGroup.visible = false;
    sviGroup.visible = true;
    sviGroup.layers.forEach((g) => { g.visible = g.title === title; });
  } else {
    lgbtqGroup.visible = true;
    sviGroup.visible = false;                              // <-- group itself off
    sviGroup.layers.forEach((g) => { g.visible = false; }); // <-- children off too
  }
}
 
  // ---------- renderers ----------
  function renderLgbtq() {
    const kEl = $("dashLgbtqKpis"), rEl = $("dashLgbtqRank"), cEl = $("dashLgbtqCard");
    if (!dash.lgbtq.length) {
      kEl.innerHTML = loadingHtml(); rEl.innerHTML = ""; cEl.innerHTML = "";
      $("dashMetroKpis").innerHTML = ""; $("dashMetroRank").innerHTML = ""; $("dashMetroCard").innerHTML = "";
      return;
    }
    const m = dash.metric, mode = dash.measure, nat = dash.lgbtqNat;
    const rows = dash.lgbtq.map((r) => ({ r, v: mval(r, m, mode) }))
      .filter((x) => Number.isFinite(x.v)).sort((a, b) => b.v - a.v);
    const hi = rows[0], lo = rows[rows.length - 1];
    const natCount = m.num.reduce((s, f) => s + nat[f], 0);
    $("dashStateNote").textContent = `${mlabel(m, mode)} · tap to zoom`;
    kEl.innerHTML =
      kpi(num(natCount), `${cap(m.label)}, all states`) +
      kpi(`${num((natCount / nat.Total) * 100, 1)}%`, "Share of all adults (18+)") +
      kpi(hi ? fmtVal(mode, hi.v) : "–", `Highest: ${hi ? hi.r.name : "–"}`) +
      kpi(lo ? fmtVal(mode, lo.v) : "–", `Lowest: ${lo ? lo.r.name : "–"}`);
    barList(rEl, rows.map((x) => ({ key: x.r.name, label: x.r.name, value: x.v, text: fmtVal(mode, x.v) })), dash.state, "pink");
 
    const sel = dash.lgbtq.find((x) => x.name === dash.state);
    cEl.innerHTML = sel
      ? lgbtqCard(sel.name, sel)
      : '<p class="dash-hint">Tap a state on the map or in the list to see every measure for it.</p>';
    renderMetros();
  }
 
  // Stacked bar showing how a group's parts split the adult population
  function compositionBar(r, group) {
    const ids = COMPOSITION[group];
    if (!ids) return "";
    const parts = ids.map((id, i) => {
      const m = LGBTQ_METRICS.find((x) => x.id === id);
      return { m, i, v: mval(r, m, "pct") };
    }).filter((p) => Number.isFinite(p.v) && p.v > 0);
    if (!parts.length) return "";
    return `<div class="dash-stack" role="img" aria-label="${esc(group)} breakdown">` +
      parts.map((p) => `<span class="seg-${p.i}" style="width:${p.v}%" title="${esc(cap(p.m.label))}: ${num(p.v, 1)}%"></span>`).join("") +
      `</div><div class="dash-keys">` +
      parts.map((p) => `<span><i class="seg-${p.i}"></i>${esc(cap(p.m.label))} ${num(p.v, 1)}%</span>`).join("") + "</div>";
  }
 
  // Card for a state or metro: every measure in the dataset, grouped, each compared with the U.S. share
  function lgbtqCard(title, r, sub = "", extraRows = "") {
    const nat = dash.lgbtqNat;
    const row = (m) => {
      const v = mval(r, m, "pct");
      if (!Number.isFinite(v)) return "";
      const n = (m.num.reduce((s, f) => s + nat[f], 0) / nat.Total) * 100, d = v - n;
      return `<div class="dash-cmp"><span>${esc(cap(m.label))}</span><strong>${num(v, 1)}%</strong>
        <span class="dash-delta ${d >= 0 ? "up" : "down"}">${d >= 0 ? "▲" : "▼"} ${num(Math.abs(d), 1)} vs U.S. ${num(n, 1)}% · ${num(sumNum(r, m))} adults</span></div>`;
    };
    const groups = [...new Set(LGBTQ_METRICS.map((m) => m.group))];
    return `<div class="dash-card"><h4>${esc(title)}</h4>${sub ? `<p class="dash-sub">${esc(sub)}</p>` : ""}` +
      extraRows +
      groups.map((g, i) => `<details class="dash-group"${i === 0 ? " open" : ""}><summary>${esc(g)}</summary>` +
        compositionBar(r, g) + LGBTQ_METRICS.filter((m) => m.group === g).map(row).join("") + "</details>").join("") +
      `<div class="dash-cmp"><span>Adults (18+)</span><strong>${num(r.Total)}</strong></div></div>`;
  }
 
  // "New York-Newark-Jersey City, NY-NJ-PA" -> "New York, NY"
  const shortMetro = (name) => {
    const [cities, states] = String(name).replace(/\s*Metro(politan)?( Statistical)? Area$/i, "").split(",");
    const city = cities.split("-")[0].trim();
    const st = (states || "").trim().split("-")[0].trim();
    return st ? `${city}, ${st}` : city;
  };
 
  function renderMetros() {
    const kEl = $("dashMetroKpis"), rEl = $("dashMetroRank"), cEl = $("dashMetroCard");
    const m = dash.metric, mode = dash.measure;
    $("dashMetroNote").textContent = `${mlabel(m, mode)} · tap to zoom`;
    if (!dash.metrosReady) { kEl.innerHTML = ""; rEl.innerHTML = loadingHtml(); cEl.innerHTML = ""; return; }
    if (!dash.metros.length) {
      kEl.innerHTML = ""; cEl.innerHTML = "";
      rEl.innerHTML = loadingHtml("Metro data isn't available right now.");
      return;
    }
    const rows = dash.metros.map((r) => ({ r, v: mval(r, m, mode) }))
      .filter((x) => Number.isFinite(x.v)).sort((a, b) => b.v - a.v);
    const nat = dash.lgbtqNat;
    const natCount = m.num.reduce((s, f) => s + nat[f], 0);
    const metroNum = dash.metros.reduce((s, r) => s + sumNum(r, m), 0);
    const metroAdults = dash.metros.reduce((s, r) => s + (Number(r.Total) || 0), 0);
    kEl.innerHTML =
      kpi(num(metroNum), `${cap(m.label)} in these ${dash.metros.length} metros`) +
      kpi(`${num((metroNum / natCount) * 100)}%`, "Share of all such adults (state totals)") +
      kpi(`${num((metroNum / metroAdults) * 100, 1)}%`, "Share of adults in these metros") +
      kpi(rows[0] ? shortMetro(rows[0].r.name) : "–", `Highest: ${mlabel(m, mode)}`);
    barList(rEl, rows.map((x) => ({
      key: x.r.name, label: shortMetro(x.r.name), title: x.r.name, value: x.v, text: fmtVal(mode, x.v)
    })), dash.metro, "pink", "metro");
 
    const idx = rows.findIndex((x) => x.r.name === dash.metro);
    if (idx < 0) { cEl.innerHTML = '<p class="dash-hint">Tap a metro on the map or in the list to see every measure for it.</p>'; return; }
    const r = rows[idx].r;
    const share = (sumNum(r, m) / natCount) * 100;
    cEl.innerHTML = lgbtqCard(
      r.name, r, `#${idx + 1} of ${rows.length} metros by ${mlabel(m, mode)}`,
      `<div class="dash-cmp"><span>Share of all ${esc(m.label)}</span><strong>${num(share, 1)}%</strong><span>of the state-total count</span></div>`
    );
  }
 
  function renderSvi() {
    const kEl = $("dashSviKpis"), hEl = $("dashSviHist"), rEl = $("dashSviRank"), cEl = $("dashSviCard");
    if (!dash.counties.length) { kEl.innerHTML = loadingHtml(); hEl.innerHTML = ""; rEl.innerHTML = ""; cEl.innerHTML = ""; return; }
    const f = dash.theme, cs = dash.counties, min = dash.minSvi;
    const above = cs.filter((c) => c[f] >= min - 1e-9);
    const popAll = cs.reduce((s, c) => s + c.E_TOTPOP, 0);
    const popAbove = above.reduce((s, c) => s + c.E_TOTPOP, 0);
    const states = Object.values(dash.states).sort((a, b) => b[f] - a[f]);
    kEl.innerHTML =
      kpi(`${num(above.length)} of ${num(cs.length)}`, "Counties at or above filter") +
      kpi(`${num((popAbove / popAll) * 100)}%`, "Share of U.S. population") +
      kpi(num(dash.sviNat[f], 2), "National average (weighted)") +
      kpi(states[0].name, `Most vulnerable state (${num(states[0][f], 2)})`);
    hEl.innerHTML = histogramSvg(cs.map((c) => c[f]), min);
    barList(rEl, states.map((s) => ({ key: s.name, label: s.name, value: s[f], text: num(s[f], 2) })), dash.state, "blue");
 
    const a = dash.clicked, agg = dash.states[dash.state];
    const src = a || agg;
    if (!src) { cEl.innerHTML = '<p class="dash-hint">Tap an area on the map to see its four theme scores.</p>'; return; }
    const title = a ? (a.LOCATION || `${a.COUNTY}, ${a.STATE}`) : agg.name;
    const sub = a ? `Population ${num(a.E_TOTPOP)}` : `Population-weighted county average · ${num(agg.pop)} people`;
    cEl.innerHTML = `<div class="dash-card"><h4>${esc(title)}</h4><p class="dash-sub">${esc(sub)}</p>` +
      SVI_FIELDS.map((k) => {
        const v = Number(src[k]);
        const ok = Number.isFinite(v) && v >= 0;
        return `<div class="dash-meter${k === f ? " on" : ""}"><span>${SVI_NAMES[k]}</span>
          <span class="dash-row-track"><span class="dash-row-fill blue" style="width:${ok ? v * 100 : 0}%"></span></span>
          <strong>${ok ? num(v, 2) : "–"}</strong></div>`;
      }).join("") + "</div>";
  }
 
  function renderCompare() {
    const sEl = $("dashCmpStats"), pEl = $("dashCmpPlot"), cEl = $("dashCmpCard");
    if (!dash.lgbtq.length || !dash.counties.length) { sEl.innerHTML = loadingHtml(); pEl.innerHTML = ""; cEl.innerHTML = ""; return; }
    const x = dash.cmpX, y = dash.cmpY;
    const pts = [];
    dash.lgbtq.forEach((r) => {
      const a = dash.states[r.name];
      const xv = mval(r, x, "pct");
      if (a && Number.isFinite(xv) && Number.isFinite(a[y])) pts.push({ key: r.name, x: xv, y: a[y] });
    });
    if (pts.length < 3) { sEl.innerHTML = loadingHtml("Not enough matching states to compare."); pEl.innerHTML = ""; cEl.innerHTML = ""; return; }
    const r = pearson(pts), ar = Math.abs(r);
    const strength = ar < 0.3 ? "weak" : ar < 0.6 ? "moderate" : "strong";
    sEl.innerHTML =
      kpi(num(pts.length), "States compared") +
      kpi(num(r, 2), "Correlation (r)") +
      kpi(ar < 0.1 ? "No clear link" : `${strength} ${r > 0 ? "positive" : "negative"}`, "Pattern across states");
    pEl.innerHTML = scatterSvg(pts, mlabel(x, "pct"), `${SVI_NAMES[y]} (0–1)`, dash.state);
    const p = pts.find((q) => q.key === dash.state);
    cEl.innerHTML = p
      ? `<div class="dash-card"><h4>${esc(p.key)}</h4>
         <div class="dash-cmp"><span>${esc(mlabel(x, "pct"))}</span><strong>${fmtVal("pct", p.x)}</strong></div>
         <div class="dash-cmp"><span>${SVI_NAMES[y]}</span><strong>${num(p.y, 2)}</strong></div></div>`
      : '<p class="dash-hint">Tap a dot (or a state on the map) to highlight it.</p>';
  }
 
  const RENDER = { lgbtq: renderLgbtq, svi: renderSvi, compare: renderCompare };
  const renderActive = () => RENDER[dash.tab]();
 
  // ---------- selection + navigation ----------
  async function zoomToState(name) {
    try {
      const res = await lgbtqPctLayer.queryFeatures({
        where: `${dash.nameField} = '${name.replace(/'/g, "''")}'`,
        returnGeometry: true, outSR: view.spatialReference
      });
      const g = res.features[0] && res.features[0].geometry;
      if (g) view.goTo(g.extent.expand(1.25), { duration: 600 });
    } catch (e) { console.warn("Zoom failed", e); }
  }
 
  async function zoomToMetro(name) {
    try {
      const res = await lgbtqMetroLayer.queryFeatures({
        where: `${dash.metroName} = '${name.replace(/'/g, "''")}'`,
        returnGeometry: true, outSR: view.spatialReference
      });
      const g = res.features[0] && res.features[0].geometry;
      if (g) view.goTo(g.type === "point" ? { target: g, zoom: 8 } : g.extent.expand(2.5), { duration: 600 });
    } catch (e) { console.warn("Metro zoom failed", e); }
  }
 
  function selectMetro(name, opts = {}) {
    dash.metro = name;
    if (opts.zoom) zoomToMetro(name);
    renderActive();
  }
 
  function selectState(name, opts = {}) {
    dash.state = name;
    if (!opts.keepClicked) dash.clicked = null;
    if (opts.zoom) zoomToState(name);
    renderActive();
  }
 
  function setTab(tab, { sync = true } = {}) {
    dash.tab = tab;
    panel.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    panel.querySelectorAll("[data-sec]").forEach((s) => { s.hidden = s.dataset.sec !== tab; });
    if (sync) syncMap();
    renderActive();
  }
 
  function setMinSvi(v) {
    dash.minSvi = Math.round(v * 100) / 100;
    $("dashSviMin").value = dash.minSvi;
    $("dashSviMinVal").textContent = dash.minSvi.toFixed(2);
    renderSvi();
    applySviFilterSoon();
  }
 
  // ---------- open / close ----------
  const isDesktop = () => window.matchMedia("(min-width: 768px)").matches;
  function setPadding(open) {
    view.padding = !open ? { top: 0, right: 0, bottom: 0, left: 0 }
      : isDesktop() ? { top: 0, right: 380, bottom: 0, left: 0 }
      : { top: 0, right: 0, bottom: Math.round(mainEl.clientHeight * 0.5), left: 0 };
  }
  function openDash() {
    panel.classList.add("open");
    mainEl.classList.add("dash-open");
    dashBtn.setAttribute("aria-expanded", "true");
    setPadding(true);
    syncMap();
    renderActive();
    ensureData().then(() => { applyLgbtqRenderer(); renderActive(); }).catch(() => {});
  }
  function closeDash() {
    panel.classList.remove("open");
    mainEl.classList.remove("dash-open");
    dashBtn.setAttribute("aria-expanded", "false");
    setPadding(false);
  }
  window.addEventListener("resize", () => { if (panel.classList.contains("open")) setPadding(true); });
 
  // Restore the dashboard to its pristine state:
  //  - state fields back to their initial values (data arrays are left alone)
  //  - DOM controls synced to match
  //  - map renderer/filter/visibility re-applied
  //  - active tab re-rendered, map recentered
  function resetDash() {
    // 1. Restore user-driven state (explicit; data arrays are intentionally kept).
    dash.tab     = "lgbtq";
    dash.state   = null;
    dash.clicked = null;
    dash.metric  = LGBTQ_METRICS[0];
    dash.measure = "pct";
    dash.theme   = "RPL_THEMES";
    dash.minSvi  = 0;
    dash.cmpX    = LGBTQ_METRICS[0];
    dash.cmpY    = "RPL_THEMES";
    dash.metro   = null;
 
    // 2. Sync the DOM controls that mirror state.
    const metricSel = $("dashLgbtqMetric");
    if (metricSel) metricSel.value = dash.metric.id;
 
    const measureSel = $("dashLgbtqMeasure");
    if (measureSel) measureSel.value = dash.measure;
 
    const themeSel = $("dashSviTheme");
    if (themeSel) themeSel.value = dash.theme;
 
    const minRange = $("dashSviMin");
    if (minRange) {
      minRange.value = dash.minSvi;
      $("dashSviMinVal").textContent = dash.minSvi.toFixed(2);
    }
 
    const cmpXSel = $("dashCmpX");
    if (cmpXSel) cmpXSel.value = dash.cmpX.id;
 
    const cmpYSel = $("dashCmpY");
    if (cmpYSel) cmpYSel.value = dash.cmpY;
 
    // 3. Re-apply map side effects driven by dashboard state.
    if (dash.lgbtq.length) applyLgbtqRenderer();
    applySviFilter();
 
    // 4. Restore layer visibility to defaults for non-tab-driven children,
    //    then re-render the active tab (which also calls syncMap()).
    lgbtqGroup.layers.forEach((l) => { l.visible = true; });
    sviGroup.layers.forEach((g) => { g.visible = false; });
    setTab(dash.tab, { sync: true });
 
    // 5. Recenter the map.
    view.goTo(INITIAL_VIEW, { duration: 600 });
  }
 
  // ---------- events ----------
  dashBtn.addEventListener("click", () => (panel.classList.contains("open") ? closeDash() : openDash()));
  $("dashClose").addEventListener("click", closeDash);
  $("dashReset").addEventListener("click", resetDash);
 
  panel.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-tab]");
    if (tab) { setTab(tab.dataset.tab); return; }
    const mt = e.target.closest("[data-metro]");
    if (mt) { selectMetro(mt.dataset.metro, { zoom: true }); return; }
    const st = e.target.closest("[data-state]");
    if (st) { selectState(st.dataset.state, { zoom: true }); return; }
    const bin = e.target.closest("[data-bin]");
    if (bin) setMinSvi(Math.min(0.95, Number(bin.dataset.bin) / 10));
  });
 
  $("dashLgbtqMetric").addEventListener("change", async (e) => {
    dash.metric = LGBTQ_METRICS.find((m) => m.id === e.target.value);
    await ensureData().catch(() => {});
    applyLgbtqRenderer();
    renderLgbtq();
  });
  $("dashLgbtqMeasure").addEventListener("change", async (e) => {
    dash.measure = e.target.value;
    await ensureData().catch(() => {});
    applyLgbtqRenderer();
    renderLgbtq();
  });
  $("dashSviTheme").addEventListener("change", (e) => {
    dash.theme = e.target.value;
    if (dash.tab === "svi") syncMap();
    renderSvi();
  });
  $("dashSviMin").addEventListener("input", (e) => setMinSvi(Number(e.target.value)));
  $("dashCmpX").addEventListener("change", (e) => { dash.cmpX = LGBTQ_METRICS.find((m) => m.id === e.target.value); renderCompare(); });
  $("dashCmpY").addEventListener("change", (e) => { dash.cmpY = e.target.value; renderCompare(); });
 
  // Clicking the map feeds the dashboard
  view.on("click", async (event) => {
    const hit = await view.hitTest(event);
    const g = hit.results.map((r) => r.graphic)
      .find((x) => x && x.layer && x.layer.type === "feature" && x.attributes);
    if (!g) return;
    const a = g.attributes, url = g.layer.url || "";
    let name = null;
 
    if ("RPL_THEMES" in a) {                                   // SVI county or tract
      dash.clicked = { ...a };
      name = String(a.STATE || "").trim();
      if (name) selectState(name, { keepClicked: true });
      if (panel.classList.contains("open") && dash.tab !== "compare") setTab("svi", { sync: false });
    } else if ("Pct_LGBTQAI" in a && /Gender_Identity/.test(url) && /\/1$/.test(url)) {   // LGBTQ state
      name = String(a[dash.nameField] || a.NAME || a.STATE_NAME || "").trim();
      if (name) selectState(name);
      if (panel.classList.contains("open") && dash.tab !== "compare") setTab("lgbtq", { sync: false });
    } else if ("Pct_LGBTQAI" in a && /Gender_Identity/.test(url) && /\/2$/.test(url)) {   // top-15 metro
      name = String(a[dash.metroName] || a.Name || a.NAME || "").trim();
      if (name) selectMetro(name);
      if (panel.classList.contains("open") && dash.tab !== "compare") setTab("lgbtq", { sync: false });
    }
    if (name && !panel.classList.contains("open") && isDesktop()) openDash();
  });
 
  // Show the dashboard when the page loads
  if (DASH_OPEN_AT_START) openDash();
 
});
 