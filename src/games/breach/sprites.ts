// Small neon sprites drawn as inline SVG (no image files).

export const SPRITE = {
  ec2: (c = "#29e0ff") => `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="5" width="28" height="30" fill="#0f1830" stroke="${c}" stroke-width="2.5"/><path d="M11 13h18M11 20h18M11 27h10" stroke="${c}" stroke-width="2.5"/><rect x="25" y="25" width="4" height="4" fill="#8cff66"/></svg>`,
  spot: () => `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="5" width="28" height="30" fill="#1f1508" stroke="#ffb000" stroke-width="2.5" stroke-dasharray="5 3"/><path d="M11 13h18M11 20h18M11 27h10" stroke="#ffb000" stroke-width="2.5"/><path d="M27 23l-3 5h4l-3 5" stroke="#ffe14d" stroke-width="2" fill="none"/></svg>`,
  ghost: () => `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="5" width="28" height="30" fill="none" stroke="#8cff66" stroke-width="2.5" stroke-dasharray="3 3"/><path d="M20 12v16M12 20h16" stroke="#8cff66" stroke-width="2.5"/></svg>`,
  db: (c: string, dashed = false) => `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M7 10v20c0 3 6 5 13 5s13-2 13-5V10" fill="#14102a" stroke="${c}" stroke-width="2.5" ${dashed ? 'stroke-dasharray="4 3"' : ""}/><ellipse cx="20" cy="10" rx="13" ry="5" fill="#14102a" stroke="${c}" stroke-width="2.5" ${dashed ? 'stroke-dasharray="4 3"' : ""}/><path d="M7 19c0 3 6 5 13 5s13-2 13-5" fill="none" stroke="${c}" stroke-width="1.6"/></svg>`,
  fan: (c: string) => `<svg class="fan" viewBox="0 0 10 14" aria-hidden="true"><rect x="3" y="0" width="4" height="4" fill="${c}"/><rect x="1" y="5" width="8" height="5" fill="${c}"/><rect x="2" y="10" width="2" height="4" fill="${c}"/><rect x="6" y="10" width="2" height="4" fill="${c}"/></svg>`
};

const I = (d: string, c = "currentColor") => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const ICON = {
  surge: I('<path d="M3 17l5-5 4 4 8-8"/><path d="M14 8h6v6"/>', "#ffe14d"),
  az: I('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', "#ff3ea5"),
  spot: I('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M10 2h4"/>', "#ffb000"),
  fail: I('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>', "#ff5a5a"),
  crash: I('<path d="M4 4l16 16M20 4L4 20"/>', "#ff5a5a"),
  corrupt: I('<path d="M4 7h16M4 12h10M4 17h6"/><path d="M16 14l5 5M21 14l-5 5"/>', "#ff3ea5"),
  calm: I('<path d="M5 12h14"/>', "#9f97c4"),
  soundOn: I('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>', "#29e0ff"),
  soundOff: I('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>', "#9f97c4"),
  ec2: I('<rect x="5" y="4" width="14" height="16"/><path d="M8 9h8M8 13h8"/>', "#29e0ff"),
  spotCard: I('<rect x="5" y="4" width="14" height="16" stroke-dasharray="3 2"/><path d="M13 9l-2 4h3l-2 4"/>', "#ffb000"),
  alb: I('<path d="M12 3v6M5 15l7-6 7 6M5 15v5M12 9v11M19 15v5"/>', "#ffe14d"),
  asg: I('<rect x="3" y="8" width="7" height="9"/><rect x="14" y="8" width="7" height="9" stroke-dasharray="2 2"/><path d="M10 12h4M12 10l2 2-2 2"/>', "#8cff66"),
  sqs: I('<rect x="3" y="7" width="18" height="10" rx="5"/><path d="M7 12h2M11 12h2M15 12h2"/>', "#ffb000"),
  sns: I('<path d="M4 10v4h3l6 4V6l-6 4z"/><path d="M17 9a4 4 0 0 1 0 6"/>', "#ff3ea5"),
  direct: I('<path d="M12 4v14M7 13l5 5 5-5"/>', "#9f97c4"),
  dlq: I('<rect x="3" y="7" width="18" height="10" rx="5"/><path d="M9 10l6 4M15 10l-6 4"/>', "#ff3ea5"),
  multiaz: I('<ellipse cx="8" cy="7" rx="5" ry="2"/><path d="M3 7v8c0 1 2 2 5 2"/><ellipse cx="16" cy="11" rx="5" ry="2" stroke-dasharray="2 2"/><path d="M11 11v8c0 1 2 2 5 2s5-1 5-2v-8"/>', "#ffe14d"),
  replica: I('<ellipse cx="12" cy="6" rx="7" ry="2.5" stroke-dasharray="3 2"/><path d="M5 6v12c0 1.4 3 2.5 7 2.5s7-1.1 7-2.5V6" stroke-dasharray="3 2"/>', "#c9c2e8"),
  backups: I('<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4M12 8v4l3 2"/>', "#29e0ff"),
  promote: I('<path d="M12 19V5M6 11l6-6 6 6"/>', "#8cff66"),
  restore: I('<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4"/>', "#8cff66"),
  rebuild: I('<path d="M4 20h16M7 20V9l5-4 5 4v11"/>', "#ff5a5a"),
  scaleup: I('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.6 3.6 3 8 3s8-1.4 8-3V6M12 11v6M9 14l3-3 3 3"/>', "#ffe14d"),
  move: I('<path d="M5 12h14M15 8l4 4-4 4M9 8l-4 4 4 4"/>', "#c9c2e8")
};
