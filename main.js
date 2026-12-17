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
    zoom: 3,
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

  const ARCGIS = "https://services.arcgis.com/P3ePLMYs2RVChkJx/ArcGIS/rest/services/";

  // Scale bands (larger number = more zoomed out)
  const BAND = {
    national:  { minScale: 0,        maxScale: 30000000 },
    state:     { minScale: 30000000, maxScale: 5000000 },
    county:    { minScale: 5000000,  maxScale: 0 },
    sviCounty: { minScale: 0,        maxScale: 2000000 },   // county shapes until ~1:2M
    sviTract:  { minScale: 2000000,  maxScale: 0 }          // then census tracts
  };

  // ======================= Shared popup field sets =======================
  const healthFields = [
    ["v002_rawvalue", "Adults reporting fair or poor health (%)"],
    ["v001_rawvalue", "Age-adjusted YPLL rate (premature death)", 0],
    ["v009_rawvalue", "Adults currently smoking (%)"],
    ["v011_rawvalue", "Adults with BMI >= 30 (%)"],
    ["v060_rawvalue", "Adults with diagnosed diabetes (%)"],
    ["v003_rawvalue", "Adults 18-64 without insurance (%)"],
    ["v004_rawvalue", "Primary care physicians per 100,000", 0],
    ["v062_rawvalue", "Mental health providers per 100,000", 0],
    ["v036_rawvalue", "Avg. physically unhealthy days / month"],
    ["v042_rawvalue", "Avg. mentally unhealthy days / month"],
    ["v063_rawvalue", "Median household income", 0],
    ["v024_rawvalue", "Children living in poverty (%)"],
    ["v051_rawvalue", "Population estimate", 0]
  ];
  const healthRenderer = choropleth(
    "v002_rawvalue", "Fair or poor health",
    [0.1, 0.15, 0.2, 0.25, 0.3], "heat"   // values are fractions in County Health Rankings
  );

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
  const otherLayers = [
    new GroupLayer({
      title: "Environmental Layers",
      layers: [
        makeLayer({
          title: "USA Forest Service Lands",
          url: ARCGIS + "USA_Forest_Service_Lands/FeatureServer/0",
          popupTemplate: popup("{unit_name}", [["Agency", "Agency"], ["unit_name", "Name"]]),
          renderer: flat([34, 139, 34, 0.45])
        }),
        makeLayer({
          title: "USA Detailed Parks",
          url: ARCGIS + "USA_Detailed_Parks/FeatureServer/0",
          popupTemplate: popup("{NAME}", [
            ["NAME", "Name"], ["FEATTYPE", "Feature type"], ["SQMI", "Area (sq mi)", 2]
          ]),
          renderer: flat([102, 194, 165, 0.5])
        }),
        makeLayer({
          title: "US Drought Intensity",
          url: "https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/US_Drought_Intensity_v1/FeatureServer/2",
          popupTemplate: popup("{Intensity_Level}", []),
          renderer: flat([253, 141, 60, 0.55])
        })
      ]
    }),

    new GroupLayer({
      title: "Society and Economy Layers",
      layers: [
        makeLayer({
          title: "USDA Census of Agriculture 2022",
          url: ARCGIS + "USDA_Census_of_Agriculture_2022_All/FeatureServer/0",
          popupTemplate: popup("Agriculture Census 2022", [
            ["SOYBEANS_ACRES_HVSD_TOT", "Soybeans - acres harvested", 0],
            ["SOYBEANS_PROD_BU_TOT", "Soybeans - production (bu)", 0],
            ["SOYBEANS_SALES_DOL_TOT", "Soybeans - sales ($)", 0],
            ["WHEAT_ACRES_HVSD_TOT", "Wheat - acres harvested", 0],
            ["WHEAT_PROD_BU_TOT", "Wheat - production (bu)", 0],
            ["WHEAT_SALES_DOL_TOT", "Wheat - sales ($)", 0],
            ["RICE_ACRES_HVSD_TOT", "Rice - acres harvested", 0],
            ["RICE_SALES_DOL_TOT", "Rice - sales ($)", 0],
            ["SORGHUM_SALES_DOL_TOT", "Sorghum - sales ($)", 0],
            ["TURKEYS_INV_TOT", "Turkeys - inventory", 0],
            ["TRACTORS_INV", "Tractors - inventory", 0],
            ["TRUCKS_INCL_P_UPS_INV_TOT", "Trucks incl. pickups - inventory", 0]
          ]),
          renderer: choropleth(
            "SOYBEANS_SALES_DOL_TOT", "Soybean sales ($)",
            [0, 1e6, 1e7, 5e7, 2e8], "teal"
          ),
          ...BAND.county
        }),

        makeLayer({
          title: "U.S. Congressional Districts (119th)",
          url: ARCGIS + "USA_119th_Congressional_Districts/FeatureServer/0",
          popupTemplate: popup("Congressional District", [
            ["STATE_NAME", "State"], ["NAME", "Representative"], ["PARTY", "Party"],
            ["SQMI", "Area (sq mi)", 2]
          ]),
          renderer: {
            type: "unique-value",
            field: "PARTY",
            defaultSymbol: fill([160, 160, 160, 0.4]),
            defaultLabel: "Other",
            uniqueValueInfos: [
              { value: "Democrat",   label: "Democrat",   symbol: fill([49, 130, 189, 0.55]) },
              { value: "Republican", label: "Republican", symbol: fill([222, 45, 38, 0.55]) }
            ]
          }
        }),

        makeLayer({
          title: "U.S. County Population Projections (SEDAC, SSP2)",
          // NOTE: the original URL ended in /layers, which isn't a valid layer endpoint.
          // Layer 0 is assumed to be total population; adjust the index if needed.
          url: "https://services.arcgis.com/jIL9msH9OI208GCb/arcgis/rest/services/US_County_Level_Population_Projections_for_2020_%e2%80%93_2100/FeatureServer/0",
          popupTemplate: popup("{NAMELSAD10}", [
            ["ssp22020", "Projected population 2020 (SSP2)", 0],
            ["ssp22050", "Projected population 2050 (SSP2)", 0],
            ["ssp22100", "Projected population 2100 (SSP2)", 0],
            ["geoid", "County ID"]
          ]),
          renderer: choropleth("ssp22050", "Population 2050 (SSP2)", [0, 1e4, 1e5, 5e5, 2e6], "purple"),
          ...BAND.county
        }),

        makeLayer({
          title: "American Indian / Alaska Native / Native Hawaiian Areas",
          url: "https://services3.arcgis.com/0Fs3HcaFfvzXvm7w/arcgis/rest/services/Climate_Mapping_Resilience_and_Adaptation_(CMRA)_Climate_and_Coastal_Inundation_Projections/FeatureServer/2",
          popupTemplate: popup("{NAME}", [
            ["NAME", "Name"],
            ["POP100", "Population (decennial)", 0],
            ["HU100", "Housing units (decennial)", 0],
            ["AREALAND", "Land area (sq m)", 0],
            ["AREAWATER", "Water area (sq m)", 0]
          ]),
          renderer: flat([186, 85, 211, 0.45])
        })
      ]
    }),

    new GroupLayer({
      title: "Climate Change Layers",
      layers: [
        makeLayer({
          title: "Climate & Environmental Burden by Tract",
          url: ARCGIS + "Climate_Impact_Lab_view/FeatureServer/0",
          popupTemplate: popup("Climate & Environmental Burden", [
            ["TPF", "Total population", 0],
            ["EBF_PFS", "Energy burden (percentile)"],
            ["PM25F_PFS", "PM2.5 in the air (percentile)"],
            ["EALR_PFS", "Expected agricultural loss rate (percentile)"],
            ["EBLR_PFS", "Expected building loss rate (percentile)"],
            ["EPLR_PFS", "Expected population loss rate (percentile)"],
            ["FLD_PFS", "Flood risk in 30 years (percentile)"],
            ["WFR_PFS", "Wildfire risk in 30 years (percentile)"],
            ["HBF_PFS", "Housing burden (percentile)"],
            ["P100_PFS", "Below 100% poverty line (percentile)"],
            ["SN_C", "Identified as disadvantaged"]
          ]),
          // Percentiles are assumed 0-1; change stops to 0-100 if your data uses that scale.
          renderer: choropleth("EBF_PFS", "Energy burden (percentile)", [0, 0.25, 0.5, 0.75, 0.95], "heat"),
          opacity: 0.8
        })
      ]
    }),

    new GroupLayer({
      title: "Health Layers",
      layers: [
        makeLayer({
          title: "National Health Data",
          url: ARCGIS + "CountyHealthRankings2020_WFL1/FeatureServer/0",
          popupTemplate: popup("National Health Data", healthFields),
          renderer: flat([0, 0, 0, 0]),
          ...BAND.national
        }),
        makeLayer({
          title: "State Health Data",
          url: ARCGIS + "CountyHealthRankings2020_WFL1/FeatureServer/1",
          popupTemplate: popup("Health Data by State", healthFields),
          renderer: healthRenderer,
          ...BAND.state
        }),
        makeLayer({
          title: "County Health Data",
          url: ARCGIS + "CountyHealthRankings2020_WFL1/FeatureServer/2",
          popupTemplate: popup("County Health Data", healthFields),
          renderer: healthRenderer,
          ...BAND.county
        })
      ]
    })
  ];

  // ---- Secondary focus: SVI explorer (pick one view at a time; off until the user turns one on) ----
  const START_WITH_SVI = false;   // set true to open with Overall SVI switched on

  const sviGroup = new GroupLayer({
    title: "Social Vulnerability (SVI) Explorer",
    visibilityMode: "exclusive",  // radio-button behavior: only one SVI view at a time
    layers: SVI_VIEWS.map(sviView).reverse()  // reversed so "Overall SVI" is first in the list
  });
  if (START_WITH_SVI) sviGroup.layers.find((g) => g.title === "Overall SVI").visible = true;

  // ---- Primary focus: LGBTQIA+ explorer (on by default) ----
  const lgbtqGroup = new GroupLayer({
    title: "LGBTQIA+ Explorer",
    visible: true,
    layers: [
      // Layer 1 = states. Percent values are 0-100 (national figure ~13.1), so the ramp is centered there.
      makeLayer({
        title: "LGBTQIA+ Adults - Percent by State",
        url: LGBTQ_URL + "1",
        popupTemplate: popup("LGBTQIA+ Adults: {NAME}", lgbtqFields),
        renderer: choropleth("Pct_LGBTQAI", "% of adults LGBTQIA+", [9.1, 11.1, 13.1, 15.1, 17.1], "pink"),
        visible: true,
        opacity: 0.8
      }),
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

  map.addMany([...otherLayers, sviGroup, lgbtqGroup]);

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
});
