// Hand-drawn ink illustrations shared by every page. icon(name, className) returns an <svg> string.
// A displacement filter ("rough") gives lines and card edges a pen-on-paper wobble.
(() => {
  const r = n => Math.round(n * 10) / 10;

  // Filters live in one hidden SVG on the page.
  document.body.insertAdjacentHTML("afterbegin", `
    <svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
      <filter id="rough" x="-3%" y="-3%" width="106%" height="106%">
        <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="1" seed="7"/>
        <feDisplacementMap in="SourceGraphic" scale="2.2" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <filter id="rough-strong" x="-3%" y="-3%" width="106%" height="106%">
        <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="11"/>
        <feDisplacementMap in="SourceGraphic" scale="3.2" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <filter id="rough-line" x="-10%" y="-10%" width="120%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="3"/>
        <feDisplacementMap in="SourceGraphic" scale="1.8" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </svg>`);

  // Points along a cubic Bézier, with the direction of travel, for drawing leaves and needles.
  function along(p0, p1, p2, p3, t) {
    const u = 1 - t;
    const x = u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0];
    const y = u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1];
    const dx = 3*u*u*(p1[0]-p0[0]) + 6*u*t*(p2[0]-p1[0]) + 3*t*t*(p3[0]-p2[0]);
    const dy = 3*u*u*(p1[1]-p0[1]) + 6*u*t*(p2[1]-p1[1]) + 3*t*t*(p3[1]-p2[1]);
    const len = Math.hypot(dx, dy) || 1;
    return { x, y, tx: dx / len, ty: dy / len };
  }

  function sprig() {
    const P = [[12, 58], [20, 44], [34, 28], [52, 6]];
    let needles = "";
    for (let t = 0.1; t <= 0.95; t += 0.075) {
      const { x, y, tx, ty } = along(...P, t);
      const len = 9 - t * 4;
      for (const side of [1, -1]) {
        const nx = -ty * side, ny = tx * side; // perpendicular
        needles += `M${r(x)} ${r(y)}l${r((tx * 0.55 + nx) * len)} ${r((ty * 0.55 + ny) * len)}`;
      }
    }
    return `<path d="M12 58C20 44 34 28 52 6"/><path d="${needles}" stroke-width="1.6"/>
      <circle class="berry" cx="20" cy="55" r="3.3"/><circle class="berry" cx="26.5" cy="57.5" r="3.3"/><circle class="berry" cx="23" cy="49.5" r="3.3"/>`;
  }

  function rosette() {
    const cx = 32, cy = 25, R = 16, n = 14;
    let d = "";
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const x = cx + R * Math.cos(a), y = cy + R * Math.sin(a);
      d += i ? `A4 4 0 0 1 ${r(x)} ${r(y)}` : `M${r(x)} ${r(y)}`;
    }
    return `<path d="M25 37 19 60l6.5-4 3.6 5.2L31 40M39 37l6 23-6.5-4-3.6 5.2L33 40"/>
      <path d="${d}Z" fill="var(--card,#fff)"/><circle cx="${cx}" cy="${cy}" r="9.5"/>
      <path d="M32 19.5l1.7 3.6 3.9.4-2.9 2.6.8 3.9-3.5-2-3.5 2 .8-3.9-2.9-2.6 3.9-.4z" stroke-width="1.5"/>`;
  }

  function laurel() {
    let out = "";
    for (const flip of [1, -1]) {
      const X = x => 80 + (x - 80) * flip;
      const P = [[78, 52], [52, 56], [22, 44], [10, 12]].map(([x, y]) => [X(x), y]);
      out += `<path d="M${P[0]}C${P[1]} ${P[2]} ${P[3]}"/>`;
      let leaves = "";
      for (let t = 0.14, i = 0; t <= 0.98; t += 0.14, i++) {
        const { x, y, tx, ty } = along(...P, t);
        for (const side of [1, -1]) {
          const ang = Math.atan2(ty, tx) * 180 / Math.PI + side * 38 * flip * -1;
          const ox = x + (-ty * side) * 0.5, oy = y + (tx * side) * 0.5;
          leaves += `<ellipse cx="${r(ox + Math.cos(ang * Math.PI / 180) * 6)}" cy="${r(oy + Math.sin(ang * Math.PI / 180) * 6)}" rx="6.4" ry="2.5" transform="rotate(${r(ang)} ${r(ox + Math.cos(ang * Math.PI / 180) * 6)} ${r(oy + Math.sin(ang * Math.PI / 180) * 6)})"/>`;
        }
      }
      out += leaves;
    }
    return out + `<path d="M74 54c3 2 9 2 12 0M80 54l-3 7M80 54l3 7" stroke-width="1.6"/>`;
  }

  function starCookie() {
    const cx = 32, cy = 33, wobble = [1, .96, 1.03, .98, 1.02];
    const pts = (R, r) => Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2, rad = (i % 2 ? r : R) * wobble[Math.floor(i / 2)];
      return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
    });
    // Rounded star: curve through each point toward the next for soft, baked corners.
    const path = ps => ps.map((p, i) => {
      const n = ps[(i + 1) % ps.length], mx = (p[0] + n[0]) / 2, my = (p[1] + n[1]) / 2;
      return (i ? "" : `M${r((p[0] + ps[ps.length - 1][0]) / 2)} ${r((p[1] + ps[ps.length - 1][1]) / 2)}`) + `Q${r(p[0])} ${r(p[1])} ${r(mx)} ${r(my)}`;
    }).join("") + "Z";
    return `<path d="${path(pts(29, 14))}"/><path d="${path(pts(21, 10))}" stroke-dasharray="1 4.2" stroke-width="2.2"/>
      <circle class="fill" cx="32" cy="33" r="2.2"/>`;
  }

  const ICONS = {
    cookie: { vb: "0 0 64 64", body: `
      <path d="M33 5.6c13.4.5 24.9 11.1 25.1 25.5.3 14.9-11.3 27-25.9 27.3C17.7 58.7 6.1 47.3 5.9 32.9 5.7 17.9 17.6 5 33 5.6z"/>
      <path d="M13 34c2.4 1.3 4.1 1.2 6-.3M41 52.5c2.2-1.2 4-1.1 5.7.4M50.5 18c1 2.1 1.1 3.9.1 5.8M27 9.8c1.9.9 3.7.8 5.4-.3" stroke-width="1.5"/>
      <g class="fill">
        <path d="M20.2 19.6c1.6-1.6 4.4-1 4.7 1.1.3 2.3-2.4 3.7-4.2 2.6-1.4-.8-1.6-2.6-.5-3.7z"/>
        <path d="M36.4 14.3c1.9-.9 4.1.6 3.7 2.6-.4 2.1-3.3 2.6-4.4 1-.8-1.1-.5-3 .7-3.6z"/>
        <path d="M44.6 28.6c2-.6 3.8 1.3 3.1 3.2-.8 2.1-3.7 2.1-4.4.3-.5-1.3.1-3.1 1.3-3.5z"/>
        <path d="M27.9 31.3c1.7-1.1 4.3.1 4.3 2.2 0 2.3-2.9 3.3-4.4 1.9-1.1-1-1.1-3.2.1-4.1z"/>
        <path d="M17.6 41.8c1.8-.8 3.9.8 3.4 2.7-.5 2-3.3 2.3-4.3.8-.7-1.1-.3-3 .9-3.5z"/>
        <path d="M33.8 44.6c1.9-.7 3.9 1.1 3.3 3-.6 2.1-3.6 2.2-4.4.5-.6-1.3 0-3.1 1.1-3.5z"/>
        <path d="M47.6 41.4c1.6-.4 3 1.2 2.4 2.7-.6 1.6-2.9 1.6-3.4.1-.4-1.1.1-2.5 1-2.8z"/>
      </g>` },
    palette: { vb: "0 0 64 64", body: `
      <path d="M32.5 7.5C17 7.2 6.3 18.6 6.1 32c-.2 13.6 10.4 24.4 24.4 24.6 4.8.1 6.4-3 4.6-6.6-1.9-3.9.6-7.3 4.9-7.4l6.4-.1c6.8-.2 11.6-5.2 11.5-12.1C57.7 17.4 46.4 7.8 32.5 7.5z"/>
      <circle cx="20" cy="24.5" r="3.4"/><circle cx="30.5" cy="16.5" r="3.4"/><circle cx="42.5" cy="18.5" r="3.4"/><circle cx="49" cy="29" r="3.4"/>
      <path d="M19.5 40.5c2.6-.9 5.6.8 5.5 3.6-.1 3-3.7 4.4-6 2.6-2-1.6-1.9-5.1.5-6.2z"/>` },
    sprig: { vb: "0 0 64 64", body: null, build: sprig },
    heart: { vb: "0 0 64 64", body: `
      <path d="M32.3 54.5C21 46.2 8.6 37.4 9.2 23.6 9.6 14.8 17.4 9.3 24.8 11.1c3.9.9 6.2 3.9 7.3 7.3 1.2-3.6 4-6.4 8.2-7.2 8-1.5 15.4 4.7 14.6 13.4-1.1 12.1-12.1 20.6-22.6 29.9z"/>
      <path d="M16 22.5c.6-3.3 3-5.4 6.2-5.6" stroke-width="1.5"/>
      <path d="M53 6.5l1.4-3.6M58 11.5l3.6-1.6M56.2 8.6l2.8-2.6" stroke-width="1.5"/>` },
    rosette: { vb: "0 0 64 64", body: null, build: rosette },
    laurel: { vb: "0 0 160 64", body: null, build: laurel },
    check: { vb: "0 0 64 64", body: `<path d="M9 35.5c4.9 4.6 8.6 9.2 12.4 15.7C29.6 34.1 40.6 20.4 56.5 9.5" stroke-width="3.4"/>` },
    gingerbread: { vb: "0 0 64 64", body: `
      <circle cx="32" cy="12.5" r="8.6"/>
      <path d="M24.6 21.4C18.4 22.4 8.4 23.4 8 29.4c-.3 4.4 6 4.2 14 2.6l-1.9 13.6c-4.6 6.4-6.4 12.2-1.6 14.2 4 1.6 7.2-4.6 13.4-11.4 6.2 6.8 9.4 13 13.4 11.4 4.8-2 3-7.8-1.6-14.2L41.8 32c8 1.6 14.3 1.8 14-2.6-.4-6-10.4-7-16.6-8"/>
      <circle class="fill" cx="29" cy="11" r="1.3"/><circle class="fill" cx="35" cy="11" r="1.3"/>
      <path d="M28.6 15.2c2.2 1.8 4.6 1.8 6.8 0" stroke-width="1.6"/>
      <circle class="fill" cx="32" cy="28" r="1.7"/><circle class="fill" cx="32" cy="35" r="1.7"/><circle class="fill" cx="32" cy="42" r="1.7"/>
      <path d="M11 27.4l2-2 2 2 2-2M47 27.4l2-2 2 2 2-2M19.5 55.5l2-2 2 2M40.5 55.5l2-2 2 2" stroke-width="1.5"/>` },
    star: { vb: "0 0 64 64", body: null, build: starCookie },
    whisk: { vb: "0 0 64 64", body: `
      <path d="M29.2 39.5h5.6l-.6 19.4c-.1 2.6-4.3 2.6-4.4 0z"/>
      <path d="M32 39.5C18.5 31 19.5 7.5 32 3.5c12.5 4 13.5 27.5 0 36"/>
      <path d="M32 39.5C25 30 25.6 9 32 3.5c6.4 5.5 7 26.5 0 36" stroke-width="1.6"/>
      <path d="M32 39.5V3.5" stroke-width="1.4"/>
      <path d="M27.5 40.5h9" />` },
    rollingpin: { vb: "0 0 64 64", body: `
      <rect x="15" y="23.5" width="34" height="17" rx="7"/>
      <path d="M15 32H6.5M49 32h8.5"/>
      <rect x="1.5" y="28.2" width="6" height="7.6" rx="3"/><rect x="56.5" y="28.2" width="6" height="7.6" rx="3"/>
      <path d="M21 28.5c3-.8 7-.9 10-.4M36 36.2c3 .5 6.6.3 9-.5" stroke-width="1.4"/>` },
    arrow: { vb: "0 0 120 80", body: `
      <path d="M112 12C82 4 46 12 30 48c-2 5-3.5 10-4.2 16"/>
      <path d="M14.5 52.5c4 4.4 7.6 8.4 11.3 12.8 4.8-4 9.4-7.4 14.6-10.4"/>` },
    sparkle: { vb: "0 0 24 24", body: `<path d="M12 1.5c.8 6.6 3 9.2 10.3 10.5-7.3 1.2-9.5 3.8-10.3 10.5-.9-6.7-3.1-9.3-10.4-10.5C8.9 10.7 11.1 8.1 12 1.5z" stroke-width="1.6"/>` },
    swash: { vb: "0 0 300 30", body: `<path d="M6 19C60 7 140 5 210 11c30 2.6 58 6.6 86 2.4"/><path d="M48 26c56-6 132-7 196-1.6" stroke-width="1.5"/>` },
    flourish: { vb: "0 0 220 24", body: `<path d="M4 13c26-9 44 7 70-1 12-3.7 19-8 32-3.5M114 8.5c13-4.5 20-.2 32 3.5 26 8 44-8 70 1"/><circle class="fill" cx="110" cy="9" r="2.6"/>` },
  };

  const cache = {};
  window.icon = (name, cls = "") => {
    const ic = ICONS[name];
    if (!ic) return "";
    cache[name] ||= ic.body ?? ic.build();
    return `<svg class="ink ${cls}" viewBox="${ic.vb}" aria-hidden="true" focusable="false"><g filter="url(#rough-line)">${cache[name]}</g></svg>`;
  };
  // Fill any <i data-icon="name"> placeholders already in the page.
  document.querySelectorAll("[data-icon]").forEach(el => {
    const tmp = document.createElement("div");
    tmp.innerHTML = window.icon(el.dataset.icon, el.className);
    const svg = tmp.firstElementChild;
    if (el.getAttribute("style")) svg.setAttribute("style", el.getAttribute("style"));
    el.replaceWith(svg);
  });
})();
