---
version: 1
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets: []
---

# Surface: HackerTube home feed (Operate mode, light theme)

Scope: src/app/page.tsx and src/components/*. Audience: Arpan, one person, scanning fast on a laptop or phone.
Job: see what the people he follows just posted, pick something, keep scrolling. Colour pinned by the brief: white primary, electric blue secondary, light.

## Direction contract

THESIS: A feed that behaves like a live broadcast board, not a template grid. The newest uploads sit in one solid electric-blue field at the top, stamped with how many minutes old they are; everything else is calm white. Refuses: dark neon, rainbow category dots, uniform rounded-card walls.

OWN-WORLD: Pure white ground, ink with a blue cast, a single electric blue (#0B50FF family) used as large fields (the "Just dropped" band, the active lane row, live and new markers) and never as decoration. Hairline blue-grey rules, 12px thumbnail radius, tabular numerals for ages and durations. One family (Schibsted Grotesk), heavy tight wordmark. Lane rail doubles as the taste profile: a pale blue bar behind each lane name shows how much of what he watches it is.

STORY: He opens it, sees the blue band with what dropped minutes ago, taps one and it plays in a dock without leaving the feed. Below, a blended scroll shaped by his lanes, with shorts gathered into shelves between long videos. The rail shows his taste moving as he watches.

FIRST VIEWPORT: Desktop 1440x900: 248px white rail (wordmark, All plus seven lanes with taste bars, live status) beside the main column. Main starts with the blue band: one large new upload (16:9, big title, age figure) with three compact new uploads stacked beside it, then the first row of the feed. Phone: wordmark and live dot, lane chips, band as a single large card plus a compact list, then the feed.

FORM: Operate app shell with persistent left rail (phone: top chips); primary action is playing a video. seed: none (pinned) "white primary, electric blue secondary, light theme".

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
