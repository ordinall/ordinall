import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT, 'assets');

const USERNAME = process.env.GITHUB_USERNAME || 'ordinall';
const TOKEN = process.env.GITHUB_TOKEN || '';
const USE_MOCK = process.argv.includes('--mock') || !TOKEN;

const THEMES = {
  dark: {
    bg: '#0e0e0d',
    bgGlow: '#3d372d',
    surface: '#141412',
    border: '#2a2926',
    borderSoft: '#1f1e1c',
    ink: '#ecebe6',
    inkSoft: '#b8b5ad',
    muted: '#75726b',
    accent: '#ff8a4c',
    accentAlt: '#e05a5a',
    barMuted: '#262522',
    barLow: '#524f49',
    barMid: '#9a968c',
    barHigh: '#ecebe6',
    barPeak: '#ff8a4c',
    langPalette: ['#ff8a4c', '#ecebe6', '#9a968c', '#636059', '#3d3b37'],
  },
  light: {
    bg: '#f7f6f1',
    bgGlow: '#e8e4d8',
    surface: '#efede6',
    border: '#dedbd2',
    borderSoft: '#e8e5dd',
    ink: '#151513',
    inkSoft: '#45433e',
    muted: '#7a776f',
    accent: '#d95d1e',
    accentAlt: '#c43e3e',
    barMuted: '#e4e1d8',
    barLow: '#c2beb4',
    barMid: '#8a867d',
    barHigh: '#2b2a27',
    barPeak: '#d95d1e',
    langPalette: ['#d95d1e', '#151513', '#7a776f', '#aba79e', '#d1cdc2'],
  },
};

const QUERY = `
query($login: String!) {
  user(login: $login) {
    followers {
      totalCount
    }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      totalCount
      nodes {
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            contributionCount
            date
          }
        }
      }
    }
  }
}
`;

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatNumber(n) {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

function getMockData() {
  // Reflects ordinall's public profile snapshot for local preview before Actions runs
  const weeks = [
    0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 3, 2, 0,
    1, 0, 0, 4, 2, 1, 0, 0, 0, 2, 5, 3, 1,
    0, 0, 2, 1, 0, 3, 6, 2, 1, 0, 1, 4, 2,
    0, 0, 3, 7, 4, 2, 1, 0, 2, 3, 1, 4, 5,
  ];
  return {
    contributions: 77,
    stars: 43,
    repos: 13,
    followers: 39,
    weeklyTotals: weeks,
    languages: [
      { name: 'JavaScript', pct: 56.4 },
      { name: 'TypeScript', pct: 18.2 },
      { name: 'HTML', pct: 12.1 },
      { name: 'CSS', pct: 8.5 },
      { name: 'Other', pct: 4.8 },
    ],
    syncedDate: new Date().toISOString().slice(0, 10),
  };
}

async function fetchGitHubData() {
  if (USE_MOCK) {
    console.log('No GITHUB_TOKEN provided (or --mock set); using preview snapshot data.');
    return getMockData();
  }

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ordinall-profile-generator',
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub API error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GraphQL error: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const repoNodes = user.repositories.nodes || [];
  const stars = repoNodes.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  // Aggregate language bytes across owned non-fork public repos
  const langMap = new Map();
  for (const repo of repoNodes) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      langMap.set(name, (langMap.get(name) || 0) + edge.size);
    }
  }

  const totalBytes = [...langMap.values()].reduce((a, b) => a + b, 0);
  const sortedLangs = [...langMap.entries()].sort((a, b) => b[1] - a[1]);

  let languages = [];
  if (totalBytes > 0) {
    const top4 = sortedLangs.slice(0, 4);
    const restBytes = sortedLangs.slice(4).reduce((s, [, v]) => s + v, 0);
    languages = top4.map(([name, bytes]) => ({
      name,
      pct: (bytes / totalBytes) * 100,
    }));
    if (restBytes > 0) {
      languages.push({ name: 'Other', pct: (restBytes / totalBytes) * 100 });
    }
  }

  const cal = user.contributionsCollection.contributionCalendar;
  const weeklyTotals = (cal.weeks || [])
    .slice(-52)
    .map((w) => w.contributionDays.reduce((s, d) => s + d.contributionCount, 0));

  return {
    contributions: cal.totalContributions,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
    weeklyTotals,
    languages,
    syncedDate: new Date().toISOString().slice(0, 10),
  };
}

function renderHeroSvg(mode) {
  const t = THEMES[mode];
  const words = [
    { text: 'weird', color: t.accent, style: 'italic', family: 'sans' },
    { text: 'useful', color: t.ink, style: 'normal', family: 'sans' },
    { text: 'janky', color: t.accent, style: 'normal', family: 'mono' },
    { text: 'scrappy', color: t.inkSoft, style: 'italic', family: 'sans' },
    { text: 'cursed', color: t.accentAlt, style: 'normal', family: 'mono' },
  ];

  const duration = words.length * 3; // 15s total loop
  const wordElements = words
    .map((w, i) => {
      const delay = (i * 3 - 0.8).toFixed(1);
      const wordClass = w.family === 'mono' ? 'mono-word' : 'sans-word';
      const fontStyle = w.style === 'italic' ? 'italic' : 'normal';
      return `
  <g class="cycle-item" style="animation-delay: ${delay}s;">
    <text x="42" y="104" class="hero-line"><tspan class="hero-prefix" fill-opacity="0">I make </tspan><tspan class="${wordClass}" fill="${w.color}" font-style="${fontStyle}" font-weight="500">${escapeXml(w.text)}</tspan><tspan class="hero-suffix" fill="${t.ink}" font-weight="500"> things.</tspan></text>
  </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="168" viewBox="0 0 800 168" role="img" aria-label="ordinall - I make things.">
  <defs>
    <radialGradient id="glow-${mode}" cx="50%" cy="45%" r="58%">
      <stop offset="0%" stop-color="${t.bgGlow}" stop-opacity="${mode === 'dark' ? '0.32' : '0.45'}"/>
      <stop offset="100%" stop-color="${t.bg}" stop-opacity="0"/>
    </radialGradient>
    <style>
      .eyebrow {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        letter-spacing: 0.14em;
        fill: ${t.muted};
      }
      .hero-line {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 40px;
        letter-spacing: -0.035em;
      }
      .hero-prefix {
        font-weight: 300;
        fill: ${t.inkSoft};
      }
      .hero-suffix {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 40px;
        letter-spacing: -0.035em;
      }
      .sans-word {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 40px;
      }
      .mono-word {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 35px;
        letter-spacing: -0.03em;
      }
      .sub {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11px;
        fill: ${t.muted};
      }
      .cycle-item {
        opacity: 0;
        animation: wordCycle ${duration}s cubic-bezier(0.22, 1, 0.36, 1) infinite;
      }
      @keyframes wordCycle {
        0%     { opacity: 0; transform: translateY(7px); }
        3.5%   { opacity: 1; transform: translateY(0px); }
        16.5%  { opacity: 1; transform: translateY(0px); }
        20%    { opacity: 0; transform: translateY(-7px); }
        100%   { opacity: 0; transform: translateY(-7px); }
      }
      .pulse-dot {
        animation: dotPulse 3s ease-in-out infinite;
      }
      @keyframes dotPulse {
        0%, 100% { opacity: 0.45; }
        50%      { opacity: 1; }
      }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="799" height="167" rx="10" fill="${t.bg}" stroke="${t.border}"/>
  <rect x="1" y="1" width="798" height="166" rx="9.5" fill="url(#glow-${mode})"/>

  <!-- Top eyebrow row -->
  <circle cx="44" cy="40" r="3" fill="${t.accent}" class="pulse-dot"/>
  <text x="56" y="44" class="eyebrow">ORDINALL</text>
  <text x="756" y="44" text-anchor="end" class="sub">ordinall.dev</text>

  <!-- Kinetic headline -->
  <text x="42" y="104" class="hero-line"><tspan class="hero-prefix">I make </tspan></text>
  ${wordElements}

  <!-- Subtle bottom metadata line -->
  <line x1="42" y1="130" x2="758" y2="130" stroke="${t.borderSoft}" stroke-width="1"/>
  <text x="42" y="149" class="sub">Abdullah Ansari</text>
  <text x="758" y="149" text-anchor="end" class="sub">small tools · web experiments · occasional chaos</text>
</svg>
`;
}

function renderStatsSvg(mode, data) {
  const t = THEMES[mode];
  const width = 800;
  const height = 228;

  // 1. Metric cells (4 equal columns across x: 42..758 => 716px)
  const metrics = [
    { label: 'CONTRIBUTIONS / 1Y', value: formatNumber(data.contributions), accent: true },
    { label: 'STARS EARNED', value: formatNumber(data.stars), accent: false },
    { label: 'PUBLIC REPOS', value: formatNumber(data.repos), accent: false },
    { label: 'FOLLOWERS', value: formatNumber(data.followers), accent: false },
  ];

  const startX = 42;
  const innerW = 716;
  const colW = innerW / 4;

  const metricSvg = metrics
    .map((m, i) => {
      const x = startX + i * colW;
      const divider =
        i > 0
          ? `<line x1="${x - 14}" y1="30" x2="${x - 14}" y2="76" stroke="${t.borderSoft}" stroke-width="1"/>`
          : '';
      const dot = m.accent
        ? `<circle cx="${x + 3.5}" cy="34.5" r="2.5" fill="${t.accent}"/>`
        : '';
      const labelX = m.accent ? x + 12 : x;
      return `
  ${divider}
  ${dot}
  <text x="${labelX}" y="38" class="label">${escapeXml(m.label)}</text>
  <text x="${x}" y="72" class="metric-val">${escapeXml(m.value)}</text>`;
    })
    .join('');

  // 2. 52-week minimalist vertical bar rhythm (x: 42..758, y: 108..150)
  const weeks = data.weeklyTotals.length ? data.weeklyTotals : Array(52).fill(0);
  const maxWeek = Math.max(1, ...weeks);
  const barCount = weeks.length;
  const gap = 5;
  const barW = (innerW - gap * (barCount - 1)) / barCount;
  const maxBarH = 38;
  const baselineY = 152;

  const barsSvg = weeks
    .map((count, i) => {
      const ratio = count / maxWeek;
      const h = count === 0 ? 3 : Math.max(6, Math.round(ratio * maxBarH));
      const x = (startX + i * (barW + gap)).toFixed(2);
      const y = baselineY - h;
      let fill = t.barMuted;
      if (count > 0) {
        if (ratio >= 0.78) fill = t.barPeak;
        else if (ratio >= 0.48) fill = t.barHigh;
        else if (ratio >= 0.22) fill = t.barMid;
        else fill = t.barLow;
      }
      return `<rect x="${x}" y="${y}" width="${barW.toFixed(2)}" height="${h}" rx="1.5" fill="${fill}"/>`;
    })
    .join('\n    ');

  // 3. Language 4px segmented strip + clean inline legend
  const langs = data.languages.length
    ? data.languages
    : [{ name: 'JavaScript', pct: 100 }];

  const segGap = 3;
  const usableW = innerW - segGap * Math.max(0, langs.length - 1);
  let cursorX = startX;
  const rawWidths = langs.map((l) => Math.max(8, (l.pct / 100) * usableW));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  const scale = usableW / rawSum;

  const langBarSvg = langs
    .map((_, i) => {
      const segW = rawWidths[i] * scale;
      const color = t.langPalette[i % t.langPalette.length];
      const rect = `<rect x="${cursorX.toFixed(2)}" y="178" width="${segW.toFixed(2)}" height="4" rx="2" fill="${color}"/>`;
      cursorX += segW + segGap;
      return rect;
    })
    .join('\n    ');

  let legendX = startX;
  const maxLegendX = 605;
  const langLegendSvg = langs
    .map((l, i) => {
      const color = t.langPalette[i % t.langPalette.length];
      const pctText = `${Math.round(l.pct)}%`;
      const itemW = 12 + l.name.length * 6.5 + 6 + pctText.length * 6.5 + 22;
      if (legendX + itemW > maxLegendX) return '';
      const item = `
    <circle cx="${legendX + 3.5}" cy="199" r="3" fill="${color}"/>
    <text x="${legendX + 12}" y="203" class="legend-name">${escapeXml(l.name)} <tspan class="legend-pct">${pctText}</tspan></text>`;
      legendX += itemW;
      return item;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="GitHub activity summary for ${escapeXml(USERNAME)}">
  <defs>
    <style>
      .label {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 9.5px;
        letter-spacing: 0.12em;
        fill: ${t.muted};
      }
      .metric-val {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
        font-size: 28px;
        font-weight: 500;
        letter-spacing: -0.03em;
        fill: ${t.ink};
      }
      .legend-name {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 10.5px;
        fill: ${t.inkSoft};
      }
      .legend-pct {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 10.5px;
        fill: ${t.muted};
      }
      .micro {
        font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 9.5px;
        letter-spacing: 0.06em;
        fill: ${t.muted};
      }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${t.bg}" stroke="${t.border}"/>

  <!-- Row 1: Core Metrics -->
  ${metricSvg}

  <line x1="42" y1="90" x2="758" y2="90" stroke="${t.borderSoft}" stroke-width="1"/>

  <!-- Row 2: 52-Week Activity Rhythm -->
  <text x="42" y="107" class="label">ACTIVITY / 52 WEEKS</text>
  <text x="758" y="107" text-anchor="end" class="micro">PEAK ${maxWeek}/WK</text>
  <g>
    ${barsSvg}
  </g>

  <!-- Row 3: Languages + Sync Footer -->
  <g>
    ${langBarSvg}
  </g>
  <g>
    ${langLegendSvg}
  </g>
  <text x="758" y="203" text-anchor="end" class="micro">SYNCED ${escapeXml(data.syncedDate)}</text>
</svg>
`;
}

async function main() {
  await fs.mkdir(ASSETS_DIR, { recursive: true });
  const data = await fetchGitHubData();

  await Promise.all([
    fs.writeFile(path.join(ASSETS_DIR, 'hero-dark.svg'), renderHeroSvg('dark'), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'hero-light.svg'), renderHeroSvg('light'), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'stats-dark.svg'), renderStatsSvg('dark', data), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'stats-light.svg'), renderStatsSvg('light', data), 'utf8'),
  ]);

  console.log(`Generated hero & stats SVGs in ${ASSETS_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
