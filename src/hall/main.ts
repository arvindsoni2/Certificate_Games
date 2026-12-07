import { totalStars } from "../shared/progress";
import { MISSIONS } from "../games/breach/missions";

interface Cabinet { code: string; name: string; modes: string; color: string; href?: string; missions?: string[] }

const CABINETS: Cabinet[] = [
  { code: "SAA-C03", name: "AWS Solutions Architect – Associate", modes: "Breach · Domain 2 playable", color: "#29e0ff",
    href: "/saa-c03/breach/", missions: MISSIONS.map(m => m.id) },
  { code: "GH-600", name: "GitHub Agentic AI Developer", modes: "Coming soon", color: "#ff3ea5" },
  { code: "TERRAFORM", name: "HashiCorp Terraform Associate", modes: "Coming soon", color: "#ffe14d" },
  { code: "MLA-C01", name: "AWS Machine Learning Engineer – Associate", modes: "Coming soon", color: "#8cff66" }
];

const grid = document.getElementById("cabinet-grid")!;
grid.innerHTML = CABINETS.map(c => {
  const max = (c.missions?.length ?? 0) * 3;
  const got = c.missions ? totalStars(c.missions) : 0;
  const pct = max ? Math.round((got / max) * 100) : 0;
  const inner = `
    <div class="marquee"><span>${c.code}</span><span>${c.href ? "PLAY" : "SOON"}</span></div>
    <div class="body">
      <div class="name">${c.name}</div>
      <div class="modes">${c.modes}</div>
      ${c.href ? `<div class="stars">★ ${got} / ${max}</div>` : ""}
      <div class="bar"><i style="width:${pct}%"></i></div>
    </div>`;
  return c.href
    ? `<a class="cab" style="--c:${c.color}" href="${c.href}" aria-label="Play ${c.code}">${inner}</a>`
    : `<div class="cab soon" style="--c:${c.color}" aria-disabled="true">${inner}</div>`;
}).join("");
