/**
 * One place for the app's icons.
 *
 *   <Icon name="edit" className="h-7 w-7" />      an SVG from ICONS below
 *   <Icon src={someImage} alt="…" />                an image file instead
 *
 * SVG icons draw in the text colour (currentColor), so colour them with a
 * text class, e.g. className="h-5 w-5 text-white". Size comes from `size`
 * (px) or from width/height classes in className, which win over `size`.
 *
 * Adding an icon: give it its own viewBox (copy it from the source SVG,
 * don't change it, or the drawing is cropped) and say whether it's drawn
 * with a fill or a stroke. Paste only the <path> elements, and change
 * fixed colours like fill="#000000" to nothing, so currentColor applies.
 */

const FILL = { fill: 'currentColor', stroke: 'none' }
const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
}

const ICONS = {
  // Delete trash can
  delete: {
    viewBox:'0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M4 7H20"></path> 
        <path d="M6 10L7.70141 19.3578C7.87432 20.3088 8.70258 21 9.66915 21H14.3308C15.2974 21 16.1257 20.3087 16.2986 19.3578L18 10"></path>
        <path d="M9 5C9 3.89543 9.89543 3 11 3H13C14.1046 3 15 3.89543 15 5V7H9V5Z"></path>
      </>
    ),
  },
  
  // Pencil on a page (Phosphor "note-pencil", filled).
  edit: {
    viewBox: '0 0 24 24',
    draw: FILL,
    content: (
      <path d="M20.0651 7.39423L7.09967 20.4114C6.72438 20.7882 6.21446 21 5.68265 21H4.00383C3.44943 21 3 20.5466 3 19.9922V18.2987C3 17.7696 3.20962 17.2621 3.58297 16.8873L16.5517 3.86681C19.5632 1.34721 22.5747 4.87462 20.0651 7.39423Z" />
    ),
  },

  // Picture with an up arrow, for "Upload final sketch" (SVG Repo).
  'upload-image': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M13 4H8.8C7.11984 4 6.27976 4 5.63803 4.32698C5.07354 4.6146 4.6146 5.07354 4.32698 5.63803C4 6.27976 4 7.11984 4 8.8V15.2C4 16.8802 4 17.7202 4.32698 18.362C4.6146 18.9265 5.07354 19.3854 5.63803 19.673C6.27976 20 7.11984 20 8.8 20H15.2C16.8802 20 17.7202 20 18.362 19.673C18.9265 19.3854 19.3854 18.9265 19.673 18.362C20 17.7202 20 16.8802 20 15.2V11" />
        <path d="M4 16L8.29289 11.7071C8.68342 11.3166 9.31658 11.3166 9.70711 11.7071L13 15M13 15L15.7929 12.2071C16.1834 11.8166 16.8166 11.8166 17.2071 12.2071L20 15M13 15L15.25 17.25" />
        <path d="M18 8V3M18 3L16 5M18 3L20 5" />
      </>
    ),
  },

  // Map pin (SVG Repo "location", filled).
  location: {
    viewBox: '-4 0 32 32',
    draw: FILL,
    content: (
      <path
        transform="translate(-106 -413)"
        d="M118,422 C116.343,422 115,423.343 115,425 C115,426.657 116.343,428 118,428 C119.657,428 121,426.657 121,425 C121,423.343 119.657,422 118,422 L118,422 Z M118,430 C115.239,430 113,427.762 113,425 C113,422.238 115.239,420 118,420 C120.761,420 123,422.238 123,425 C123,427.762 120.761,430 118,430 L118,430 Z M118,413 C111.373,413 106,418.373 106,425 C106,430.018 116.005,445.011 118,445 C119.964,445.011 130,429.95 130,425 C130,418.373 124.627,413 118,413 L118,413 Z"
      />
    ),
  },

  // Outline map pin, for fields (SVG Repo).
  'location-outline': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M12 21C15.5 17.4 19 14.1764 19 10.2C19 6.22355 15.866 3 12 3C8.13401 3 5 6.22355 5 10.2C5 14.1764 8.5 17.4 12 21Z" />
        <path d="M12 13C13.6569 13 15 11.6569 15 10C15 8.34315 13.6569 7 12 7C10.3431 7 9 8.34315 9 10C9 11.6569 10.3431 13 12 13Z" />
      </>
    ),
  },

  // Close / clear (SVG Repo, filled X).
  close: {
    viewBox: '0 0 1024 1024',
    draw: FILL,
    content: (
      <path d="M195.2 195.2a64 64 0 0 1 90.496 0L512 421.504 738.304 195.2a64 64 0 0 1 90.496 90.496L602.496 512 828.8 738.304a64 64 0 0 1-90.496 90.496L512 602.496 285.696 828.8a64 64 0 0 1-90.496-90.496L421.504 512 195.2 285.696a64 64 0 0 1 0-90.496z" />
    ),
  },

  // Chevron pointing up.
  'chevron-up': {
    viewBox: '0 0 20 20',
    draw: { ...STROKE, strokeWidth: 1.8 },
    content: <path d="M5 12.5 10 7.5l5 5" />,
  },

  // An "i" in a circle: more information on hover or tap (InfoTip.jsx).
  // An open book, for Personal Reflection.
  book: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M12 6.5C10.3 5.2 7.9 4.5 4 4.5v13c3.9 0 6.3.7 8 2 1.7-1.3 4.1-2 8-2v-13c-3.9 0-6.3.7-8 2z" />
        <path d="M12 6.5v13" />
      </>
    ),
  },
  // Envelope, for Contact in the menu.
  mail: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3.5 6.5 12 13l8.5-6.5" />
      </>
    ),
  },
  // Exit: an open door frame and an arrow leaving it, for Sign out.
  exit: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M14 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7" />
        <path d="M10 12h10" />
        <path d="M17 8.5 20.5 12 17 15.5" />
      </>
    ),
  },
  info: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="12" cy="12" r="9.5" />
        <path d="M12 11v6" />
        <circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
      </>
    ),
  },

  // Camera, for "Take photo" (line icon, design handoff).
  mic: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      </>
    ),
  },
  video: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="3" y="6" width="13" height="12" rx="2" />
        <path d="m16 10.5 5-3v9l-5-3z" />
      </>
    ),
  },
  camera: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" />
        <circle cx="12" cy="13.5" r="3.5" />
      </>
    ),
  },

  // Guide rail (GuideStage.jsx): the collapsed Guides button and the
  // four groups. From the design handoff.
  layers: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M12 3 3 8l9 5 9-5-9-5Z" />
        <path d="m3 13 9 5 9-5" />
      </>
    ),
  },
  'guide-plan': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
  },
  'guide-space': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M2 12h20" strokeDasharray="3 3" />
        <path d="M4 20 12 12 20 20" />
        <path d="M4 4l8 8 8-8" />
      </>
    ),
  },
  'guide-shape': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="3" y="9" width="12" height="12" rx="1" />
        <circle cx="16" cy="8" r="5" />
      </>
    ),
  },
  'guide-value': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" />
      </>
    ),
  },

  // Check mark (selected style card, done steps).
  check: {
    viewBox: '0 0 24 24',
    draw: { ...STROKE, strokeWidth: 3 },
    content: <path d="m5 12 5 5 9-10" />,
  },

  // Habits (Feedback tab): a loop, something repeated.
  habit: {
    viewBox: '0 0 24 24',
    draw: { ...STROKE, strokeWidth: 2 },
    content: (
      <>
        <path d="M4 12a8 8 0 0 1 14-5.3" />
        <path d="M20 12a8 8 0 0 1-14 5.3" />
        <path d="M18 3v4h-4" />
        <path d="M6 21v-4h4" />
      </>
    ),
  },

  // Opportunities (Feedback tab): an arrow up and forward.
  opportunity: {
    viewBox: '0 0 24 24',
    draw: { ...STROKE, strokeWidth: 2 },
    content: (
      <>
        <path d="M7 17 17 7" />
        <path d="M9 7h8v8" />
      </>
    ),
  },

  // Pen, for the Marks step.
  // A pointing hand, index finger up: the Explore tool (December 12, 2026),
  // where the sketcher traces what caught their eye with a finger.
  pointer: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M22 14a8 8 0 0 1-8 8" />
        <path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2" />
        <path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1" />
        <path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10" />
        <path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
      </>
    ),
  },
  pen: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M4 20l4-1 11-11-3-3L5 16l-1 4Z" />,
  },

  // Marks tools (Marks.jsx MarkRail): Color, Eraser, Line
  // thickness and Undo, beside Pen above.
  color: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M12 3c3.5 4.2 6 7.6 6 10.5a6 6 0 0 1-12 0C6 10.6 8.5 7.2 12 3Z" />,
  },
  eraser: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M4.5 15.5 14 6a2 2 0 0 1 2.8 0l2.7 2.7a2 2 0 0 1 0 2.8L12 19H8l-3.5-3.5Z" />
        <path d="m9.5 10.5 5 5" />
        <path d="M12 19h8" />
      </>
    ),
  },
  thickness: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M4 6h16" strokeWidth="1" />
        <path d="M4 12h16" strokeWidth="2" />
        <path d="M4 18h16" strokeWidth="3.5" />
      </>
    ),
  },
  undo: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M9 14 4 9l5-5" />
        <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
      </>
    ),
  },

  // Chevron pointing right, for the next button inside a picked choice.
  'chevron-right': {
    viewBox: '0 0 20 20',
    draw: { ...STROKE, strokeWidth: 1.8 },
    content: <path d="M7.5 5 12.5 10l-5 5" />,
  },

  // Chevron pointing left, for Back to the previous guide question.
  'chevron-left': {
    viewBox: '0 0 20 20',
    draw: { ...STROKE, strokeWidth: 1.8 },
    content: <path d="M12.5 5 7.5 10l5 5" />,
  },

  // Chevron pointing down (chevron-up, flipped).
  'chevron-down': {
    viewBox: '0 0 20 20',
    draw: { ...STROKE, strokeWidth: 1.8 },
    content: <path d="M5 7.5 10 12.5l5-5" />,
  },

  // Plan read tips (PlanReadCard): a bookmark, outlined. Filled when on.
  bookmark: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.2a.4.4 0 0 1-.65.3L12 16l-5.85 4.5a.4.4 0 0 1-.65-.3V4a.5.5 0 0 1 .5-.5Z" />,
  },
  'bookmark-filled': {
    viewBox: '0 0 24 24',
    draw: { ...STROKE, fill: 'currentColor' },
    content: <path d="M6 3.5h12a.5.5 0 0 1 .5.5v16.2a.4.4 0 0 1-.65.3L12 16l-5.85 4.5a.4.4 0 0 1-.65-.3V4a.5.5 0 0 1 .5-.5Z" />,
  },

  // Plan read thumbs (PlanReadCard): agree, disagree.
  'thumb-up': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M7 10v11" />
        <path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.5l-2.3 8A2 2 0 0 1 17.5 22H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h2.8a2 2 0 0 0 1.8-1.1L12 3a3.1 3.1 0 0 1 3 2.9Z" />
      </>
    ),
  },
  'thumb-down': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M17 14V3" />
        <path d="M9 18.1 10 14H4.2a2 2 0 0 1-1.9-2.5l2.3-8A2 2 0 0 1 6.5 2H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2.8a2 2 0 0 0-1.8 1.1L12 21a3.1 3.1 0 0 1-3-2.9Z" />
      </>
    ),
  },

  // Community pages (Sketcher, Sketch Detail, PaintEditor). Simple 24px
  // outline shapes, drawn for SketchConnect.
  facebook: {
    viewBox: '0 0 24 24',
    draw: FILL,
    content: <path d="M22 12a10 10 0 1 0-11.56 9.88v-6.99H7.9V12h2.54V9.8c0-2.5 1.49-3.89 3.78-3.89 1.09 0 2.24.2 2.24.2v2.46h-1.26c-1.24 0-1.63.77-1.63 1.56V12h2.78l-.44 2.89h-2.34v6.99A10 10 0 0 0 22 12z" />,
  },
  instagram: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.3" cy="6.7" r="0.6" fill="currentColor" />
      </>
    ),
  },
  comment: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5z" />,
  },
  heart: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10z" />,
  },
  // Interested in an event (Explore's event rows, the event page)
  checkbox: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <rect x="4" y="4" width="16" height="16" rx="3" />,
  },
  'checkbox-checked': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" />
        <path d="M8 12.5l2.7 2.7L16.2 9.5" stroke="#fff" />
      </>
    ),
  },
  'heart-filled': {
    viewBox: '0 0 24 24',
    draw: FILL,
    content: <path d="M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10z" />,
  },
  share: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M12 15V3" />
        <path d="M8 7l4-4 4 4" />
        <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
      </>
    ),
  },
  search: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="M16 16l4.5 4.5" />
      </>
    ),
  },
  // Capture's tools (design doc, item 57). Camera, crop and palette are
  // Ionicons 7 (MIT, ionic.io/ionicons), at the app's line weight (2 in 24
  // is 40 in their 512). The value tiles are drawn for the app.
  capture: {
    viewBox: '0 0 512 512',
    draw: { ...STROKE, strokeWidth: 40 },
    content: (
      <>
        <path d="M350.54 148.68l-26.62-42.06C318.31 100.08 310.62 96 302 96h-92c-8.62 0-16.31 4.08-21.92 10.62l-26.62 42.06C155.85 155.23 148.62 160 140 160H80a32 32 0 00-32 32v192a32 32 0 0032 32h352a32 32 0 0032-32V192a32 32 0 00-32-32h-59c-8.65 0-16.85-4.77-22.46-11.32z" />
        <circle cx="256" cy="272" r="80" />
        <path d="M124 158v-22h-24v22" />
      </>
    ),
  },
  crop: {
    viewBox: '0 0 512 512',
    draw: { ...STROKE, strokeWidth: 40 },
    content: (
      <>
        <path d="M144 48v272a48 48 0 0048 48h272" />
        <path d="M368 304V192a48 48 0 00-48-48H208M368 368v96M144 144H48" />
      </>
    ),
  },
  palette: {
    viewBox: '0 0 512 512',
    draw: { ...STROKE, strokeWidth: 40 },
    content: (
      <>
        <path d="M430.11 347.9c-6.6-6.1-16.3-7.6-24.6-9-11.5-1.9-15.9-4-22.6-10-14.3-12.7-14.3-31.1 0-43.8l30.3-26.9c46.4-41 46.4-108.2 0-149.2-34.2-30.1-80.1-45-127.8-45-55.7 0-113.9 20.3-158.8 60.1-83.5 73.8-83.5 194.7 0 268.5 41.5 36.7 97.5 55 152.9 55.4h1.7c55.4 0 110-17.9 148.8-52.4 14.4-12.7 11.99-36.6.1-47.7z" />
        <g fill="currentColor" stroke="none">
          <circle cx="144" cy="208" r="32" />
          <circle cx="152" cy="311" r="32" />
          <circle cx="224" cy="144" r="32" />
          <circle cx="256" cy="367" r="48" />
          <circle cx="328" cy="144" r="32" />
        </g>
      </>
    ),
  },
  // Three values side by side: light, middle, dark.
  'value-tiles': {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="2.5" y="6" width="6.33" height="12" rx="1" />
        <rect x="8.83" y="6" width="6.33" height="12" fill="currentColor" fillOpacity="0.45" />
        <rect x="15.17" y="6" width="6.33" height="12" rx="1" fill="currentColor" />
      </>
    ),
  },
  // AI: a large four-point sparkle and a small one (Capture's Tips tool).
  // Drawn for the app, in its line style.
  sparkle: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M10 3.5c.6 3.6 2.4 5.4 6 6-3.6.6-5.4 2.4-6 6-.6-3.6-2.4-5.4-6-6 3.6-.6 5.4-2.4 6-6Z" />
        <path d="M18 14.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5Z" />
      </>
    ),
  },
  star: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9z" />,
  },
  'star-filled': {
    viewBox: '0 0 24 24',
    draw: FILL,
    content: <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9z" />,
  },
  plus: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: <path d="M12 5v14M5 12h14" />,
  },
  globe: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M3.5 12h17" />
        <path d="M12 3.5c2.4 2.4 3.5 5.3 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.3-3.5-8.5s1.1-6.1 3.5-8.5z" />
      </>
    ),
  },
  link: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1.2 1.2" />
        <path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1.2-1.2" />
      </>
    ),
  },
  lock: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="5" y="10.5" width="14" height="10" rx="1.5" />
        <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
      </>
    ),
  },
  images: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
        <circle cx="9" cy="10" r="1.5" />
        <path d="M20.5 16l-5-5-8.5 8" />
      </>
    ),
  },
  stack: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <rect x="7.5" y="7.5" width="12" height="12" rx="1" />
        <path d="M4.5 16.5v-11a1 1 0 0 1 1-1h11" />
      </>
    ),
  },
  expand: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <path d="M14 4h6v6" />
        <path d="M20 4l-7 7" />
        <path d="M10 20H4v-6" />
        <path d="M4 20l7-7" />
      </>
    ),
  },
  alert: {
    viewBox: '0 0 24 24',
    draw: STROKE,
    content: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7.5v5.5" />
        <path d="M12 16.25v.25" />
      </>
    ),
  },
  'check-circle': {
    viewBox: '0 0 24 24',
    draw: FILL,
    content: <path d="M12 2.75a9.25 9.25 0 1 0 0 18.5 9.25 9.25 0 0 0 0-18.5zm-1.2 13.3-3.6-3.6 1.4-1.4 2.2 2.2 4.8-4.8 1.4 1.4z" />,
  },
}

export function Icon({ name, src, alt = '', size = 24, className = '', ...props }) {
  // An image file: render it as an <img>.
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        width={size}
        height={size}
        className={`select-none object-contain ${className}`}
        {...props}
      />
    )
  }

  const icon = ICONS[name]
  if (!icon) {
    if (import.meta.env.DEV) console.warn(`Icon: no icon named "${name}"`)
    return null
  }

  return (
    <svg
      viewBox={icon.viewBox}
      width={size}
      height={size}
      aria-hidden={alt ? undefined : true}
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      className={`shrink-0 ${className}`}
      {...icon.draw}
      {...props}
    >
      {icon.content}
    </svg>
  )
}

export default Icon
