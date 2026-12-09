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
    bg: '#0d0e10',
    bgGlow: '#2b3d63',
    border: '#23262e',
    borderSoft: '#191c22',
    ink: '#eceef2',
    inkSoft: '#b4b9c4',
    muted: '#7a808d',
    accent: '#7aa2f7',
    barMuted: '#1d2027',
    barLow: '#3d4452',
    barMid: '#7c8599',
    barHigh: '#dfe3ec',
    barPeak: '#7aa2f7',
    langPalette: ['#7aa2f7', '#eceef2', '#9aa1ad', '#5e6573', '#323640'],
  },
  light: {
    bg: '#f7f8fa',
    bgGlow: '#dbe5f7',
    border: '#dfe3ea',
    borderSoft: '#e9ecf2',
    ink: '#14161a',
    inkSoft: '#454b57',
    muted: '#747b89',
    accent: '#3563d8',
    barMuted: '#e4e7ee',
    barLow: '#bfc6d4',
    barMid: '#858fa3',
    barHigh: '#272c36',
    barPeak: '#3563d8',
    langPalette: ['#3563d8', '#14161a', '#747b89', '#a6aebf', '#cfd5e0'],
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
  const weeks = [
    0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 3, 2, 0,
    1, 0, 0, 4, 2, 1, 0, 0, 0, 2, 5, 3, 1,
    0, 0, 2, 1, 0, 3, 14, 2, 1, 0, 1, 4, 2,
    0, 0, 3, 28, 12, 2, 1, 0, 2, 3, 1, 4, 5,
  ];
  return {
    contributions: 79,
    stars: 44,
    repos: 10,
    followers: 38,
    weeklyTotals: weeks,
    languages: [
      { name: 'ShaderLab', pct: 26 },
      { name: 'JavaScript', pct: 21 },
      { name: 'C', pct: 16 },
      { name: 'HTML', pct: 15 },
      { name: 'Other', pct: 22 },
    ],
  };
}

async function fetchGitHubData() {
  if (USE_MOCK) {
    console.log('No GITHUB_TOKEN provided (or --mock set); using local snapshot data.');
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
  };
}

function renderProfileSvg(mode, data) {
  const t = THEMES[mode];
  const width = 800;
  const height = 316;
  const startX = 44;
  const innerW = 712;

  // 1. Metrics row (4 clean sans-serif columns)
  const metrics = [
    { label: 'Contributions', value: formatNumber(data.contributions) },
    { label: 'Stars', value: formatNumber(data.stars) },
    { label: 'Repositories', value: formatNumber(data.repos) },
    { label: 'Followers', value: formatNumber(data.followers) },
  ];
  const colW = innerW / 4;
  const metricSvg = metrics
    .map((m, i) => {
      const x = startX + i * colW;
      const divider =
        i > 0
          ? `<line x1="${x - 16}" y1="162" x2="${x - 16}" y2="202" stroke="${t.borderSoft}" stroke-width="1"/>`
          : '';
      return `
  ${divider}
  <text x="${x}" y="173" class="metric-label">${escapeXml(m.label)}</text>
  <text x="${x}" y="201" class="metric-val">${escapeXml(m.value)}</text>`;
    })
    .join('');

  // 2. 52-week minimalist bar rhythm with calm ambient wave
  const weeks = data.weeklyTotals.length ? data.weeklyTotals : Array(52).fill(0);
  const maxWeek = Math.max(1, ...weeks);
  const barCount = weeks.length;
  const gap = 5;
  const barW = (innerW - gap * (barCount - 1)) / barCount;
  const maxBarH = 30;
  const baselineY = 256;

  const barsSvg = weeks
    .map((count, i) => {
      const ratio = count / maxWeek;
      const h = count === 0 ? 2.5 : Math.max(5, Math.round(ratio * maxBarH));
      const x = (startX + i * (barW + gap)).toFixed(2);
      const y = (baselineY - h).toFixed(2);
      let fill = t.barMuted;
      let cls = '';
      let style = '';
      if (count > 0) {
        if (ratio >= 0.78) {
          fill = t.barPeak;
          cls = ' class="bar-peak"';
        } else if (ratio >= 0.45) {
          fill = t.barHigh;
          cls = ' class="bar-active"';
        } else if (ratio >= 0.2) {
          fill = t.barMid;
          cls = ' class="bar-active"';
        } else {
          fill = t.barLow;
          cls = ' class="bar-active"';
        }
        const delay = (i * 0.14).toFixed(2);
        style = ` style="animation-delay:${delay}s;"`;
      }
      return `<rect x="${x}" y="${y}" width="${barW.toFixed(2)}" height="${h}" rx="1.25" fill="${fill}"${cls}${style}/>`;
    })
    .join('\n    ');

  // 3. Ultra-thin 3px language strip + clean sans-serif legend
  const langs = data.languages.length
    ? data.languages
    : [{ name: 'JavaScript', pct: 100 }];

  const segGap = 3;
  const usableW = innerW - segGap * Math.max(0, langs.length - 1);
  const rawWidths = langs.map((l) => Math.max(8, (l.pct / 100) * usableW));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  const scale = usableW / rawSum;

  let cursorX = startX;
  const langBarSvg = langs
    .map((_, i) => {
      const segW = rawWidths[i] * scale;
      const color = t.langPalette[i % t.langPalette.length];
      const rect = `<rect x="${cursorX.toFixed(2)}" y="272" width="${segW.toFixed(2)}" height="3" rx="1.5" fill="${color}"/>`;
      cursorX += segW + segGap;
      return rect;
    })
    .join('\n    ');

  let legendX = startX;
  const maxLegendX = 740;
  const langLegendSvg = langs
    .map((l, i) => {
      const color = t.langPalette[i % t.langPalette.length];
      const pctText = `${Math.round(l.pct)}%`;
      const itemW = 12 + l.name.length * 6.4 + 6 + pctText.length * 6.4 + 24;
      if (legendX + itemW > maxLegendX) return '';
      const item = `
    <circle cx="${legendX + 3}" cy="292" r="2.75" fill="${color}"/>
    <text x="${legendX + 11}" y="296" class="legend-name">${escapeXml(l.name)} <tspan class="legend-pct">${pctText}</tspan></text>`;
      legendX += itemW;
      return item;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="ordinall — Abdullah Ansari GitHub Profile">
  <defs>
    <radialGradient id="glow-${mode}" cx="24%" cy="22%" r="58%">
      <stop offset="0%" stop-color="${t.bgGlow}" stop-opacity="${mode === 'dark' ? '0.34' : '0.45'}"/>
      <stop offset="100%" stop-color="${t.bg}" stop-opacity="0"/>
    </radialGradient>

    <linearGradient id="sweep-${mode}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${t.accent}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${t.accent}" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="${t.accent}" stop-opacity="0"/>
    </linearGradient>

    <clipPath id="rule-clip-${mode}">
      <rect x="44" y="139" width="712" height="2"/>
    </clipPath>

    <style>
      text {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
      }
      .handle {
        font-size: 13px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .hero-title {
        font-size: 40px;
        letter-spacing: -0.035em;
      }
      .hero-light {
        font-weight: 300;
        fill: ${t.inkSoft};
      }
      .hero-strong {
        font-weight: 500;
        fill: ${t.ink};
      }
      .hero-sub {
        font-size: 13.5px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .metric-label {
        font-size: 11.5px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .metric-val {
        font-size: 26px;
        font-weight: 500;
        letter-spacing: -0.03em;
        fill: ${t.ink};
      }
      .legend-name {
        font-size: 11.5px;
        font-weight: 400;
        fill: ${t.inkSoft};
      }
      .legend-pct {
        font-size: 11.5px;
        font-weight: 400;
        fill: ${t.muted};
      }

      /* Calm, restrained ambient motion */
      .glow-ambient {
        animation: glowBreathe 8s ease-in-out infinite;
      }
      @keyframes glowBreathe {
        0%, 100% { opacity: 0.7; }
        50%      { opacity: 1; }
      }

      .pulse-dot {
        animation: dotPulse 3.6s ease-in-out infinite;
      }
      @keyframes dotPulse {
        0%, 100% { opacity: 0.4; }
        50%      { opacity: 1; }
      }

      .rule-sweep {
        animation: hairlineSweep 7.5s cubic-bezier(0.45, 0, 0.55, 1) infinite;
      }
      @keyframes hairlineSweep {
        0%   { transform: translateX(-160px); opacity: 0; }
        12%  { opacity: 0.9; }
        52%  { opacity: 0.9; }
        65%  { transform: translateX(760px); opacity: 0; }
        100% { transform: translateX(760px); opacity: 0; }
      }

      .bar-active {
        animation: barWave 9s ease-in-out infinite;
      }
      @keyframes barWave {
        0%, 76%, 100% { opacity: 0.82; }
        88%           { opacity: 1; }
      }

      .bar-peak {
        animation: peakGlow 4.2s ease-in-out infinite;
      }
      @keyframes peakGlow {
        0%, 100% { opacity: 0.74; }
        50%      { opacity: 1; }
      }
    </style>
  </defs>

  <!-- Unified canvas -->
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${t.bg}" stroke="${t.border}"/>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="11.5" fill="url(#glow-${mode})" class="glow-ambient"/>

  <!-- Header -->
  <circle cx="47" cy="37" r="2.75" fill="${t.accent}" class="pulse-dot"/>
  <text x="58" y="41" class="handle">ordinall</text>
  <text x="756" y="41" text-anchor="end" class="handle">ordinall.dev</text>

  <text x="44" y="92" class="hero-title"><tspan class="hero-light">I make </tspan><tspan class="hero-strong">things</tspan><tspan fill="${t.accent}" font-weight="500">.</tspan></text>
  <text x="44" y="117" class="hero-sub">Abdullah Ansari  ·  software, small tools &amp; web experiments</text>

  <!-- Hairline with subtle light trace -->
  <line x1="44" y1="140" x2="756" y2="140" stroke="${t.borderSoft}" stroke-width="1"/>
  <g clip-path="url(#rule-clip-${mode})">
    <rect x="44" y="139.5" width="150" height="1.2" fill="url(#sweep-${mode})" class="rule-sweep"/>
  </g>

  <!-- Live Metrics -->
  ${metricSvg}

  <!-- 52-Week Activity Rhythm -->
  <g>
    ${barsSvg}
  </g>

  <!-- Languages -->
  <g>
    ${langBarSvg}
  </g>
  <g>
    ${langLegendSvg}
  </g>
</svg>
`;
}

async function main() {
  await fs.mkdir(ASSETS_DIR, { recursive: true });
  const data = await fetchGitHubData();

  await Promise.all([
    fs.writeFile(path.join(ASSETS_DIR, 'profile-dark.svg'), renderProfileSvg('dark', data), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'profile-light.svg'), renderProfileSvg('light', data), 'utf8'),
  ]);

  console.log(`Generated unified profile SVGs in ${ASSETS_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
