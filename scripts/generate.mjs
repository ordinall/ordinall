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
    border: '#22252c',
    divider: '#1a1d23',
    ink: '#eef0f4',
    inkSoft: '#b0b6c2',
    muted: '#767d8b',
    accent: '#7aa2f7',
    barEmpty: '#1b1e25',
    barLow: '#353b47',
    barMid: '#687185',
    barHigh: '#c7cdd9',
    barPeak: '#7aa2f7',
    langPalette: ['#7aa2f7', '#d8dde6', '#8d95a5', '#555c6b', '#2e333d'],
  },
  light: {
    bg: '#ffffff',
    border: '#e1e4ea',
    divider: '#eef0f4',
    ink: '#14171d',
    inkSoft: '#49505e',
    muted: '#737b8a',
    accent: '#3563d8',
    barEmpty: '#eceef3',
    barLow: '#c5cbd7',
    barMid: '#8a93a6',
    barHigh: '#2f3542',
    barPeak: '#3563d8',
    langPalette: ['#3563d8', '#1f242e', '#767f91', '#aab2c2', '#d5d9e2'],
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
  const height = 272;
  const padX = 36;
  const innerW = width - padX * 2; // 728

  // 1. Metrics row (4 clean columns)
  const metrics = [
    { label: 'Contributions (1y)', value: formatNumber(data.contributions) },
    { label: 'Stars', value: formatNumber(data.stars) },
    { label: 'Repositories', value: formatNumber(data.repos) },
    { label: 'Followers', value: formatNumber(data.followers) },
  ];
  const colW = innerW / 4;
  const metricSvg = metrics
    .map((m, i) => {
      const x = padX + i * colW;
      const divider =
        i > 0
          ? `<line x1="${x - 16}" y1="112" x2="${x - 16}" y2="148" stroke="${t.divider}" stroke-width="1"/>`
          : '';
      return `
  ${divider}
  <text x="${x}" y="122" class="metric-label">${escapeXml(m.label)}</text>
  <text x="${x}" y="147" class="metric-val">${escapeXml(m.value)}</text>`;
    })
    .join('');

  // 2. 52-week contribution bar graph (clean draw-in from baseline on load)
  const weeks = data.weeklyTotals.length ? data.weeklyTotals : Array(52).fill(0);
  const maxWeek = Math.max(1, ...weeks);
  const barCount = weeks.length;
  const gap = 5;
  const barW = (innerW - gap * (barCount - 1)) / barCount;
  const maxBarH = 32;
  const baselineY = 204;

  const barsSvg = weeks
    .map((count, i) => {
      const ratio = count / maxWeek;
      const h = count === 0 ? 2 : Math.max(5, Math.round(ratio * maxBarH));
      const x = (padX + i * (barW + gap)).toFixed(2);
      const y = (baselineY - h).toFixed(2);
      let fill = t.barEmpty;
      if (count > 0) {
        if (ratio >= 0.72) fill = t.barPeak;
        else if (ratio >= 0.42) fill = t.barHigh;
        else if (ratio >= 0.18) fill = t.barMid;
        else fill = t.barLow;
      }
      const delay = (0.08 + i * 0.014).toFixed(3);
      return `<rect x="${x}" y="${y}" width="${barW.toFixed(2)}" height="${h}" rx="1.25" fill="${fill}" class="bar" style="animation-delay:${delay}s;"/>`;
    })
    .join('\n    ');

  // 3. Language bar (smooth left-to-right draw-in) + crisp inline labels
  const langs = data.languages.length
    ? data.languages
    : [{ name: 'JavaScript', pct: 100 }];

  const segGap = 3;
  const usableW = innerW - segGap * Math.max(0, langs.length - 1);
  const rawWidths = langs.map((l) => Math.max(8, (l.pct / 100) * usableW));
  const rawSum = rawWidths.reduce((a, b) => a + b, 0);
  const scale = usableW / rawSum;

  let cursorX = padX;
  const langBarSvg = langs
    .map((_, i) => {
      const segW = rawWidths[i] * scale;
      const color = t.langPalette[i % t.langPalette.length];
      const rect = `<rect x="${cursorX.toFixed(2)}" y="222" width="${segW.toFixed(2)}" height="3" rx="1.5" fill="${color}"/>`;
      cursorX += segW + segGap;
      return rect;
    })
    .join('\n    ');

  let legendX = padX;
  const maxLegendX = width - padX;
  const langLegendSvg = langs
    .map((l, i) => {
      const color = t.langPalette[i % t.langPalette.length];
      const pctText = `${Math.round(l.pct)}%`;
      const itemW = 12 + l.name.length * 6.4 + 6 + pctText.length * 6.4 + 24;
      if (legendX + itemW > maxLegendX) return '';
      const item = `
    <circle cx="${legendX + 3}" cy="243" r="2.75" fill="${color}"/>
    <text x="${legendX + 11}" y="247" class="legend-name">${escapeXml(l.name)} <tspan class="legend-pct">${pctText}</tspan></text>`;
      legendX += itemW;
      return item;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Abdullah Ansari (ordinall) GitHub Profile">
  <defs>
    <style>
      text {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
      }
      .name {
        font-size: 21px;
        font-weight: 600;
        letter-spacing: -0.025em;
        fill: ${t.ink};
      }
      .handle {
        font-size: 13.5px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .tagline {
        font-size: 13.5px;
        font-weight: 400;
        fill: ${t.inkSoft};
      }
      .site {
        font-size: 13px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .metric-label {
        font-size: 11.5px;
        font-weight: 400;
        fill: ${t.muted};
      }
      .metric-val {
        font-size: 22px;
        font-weight: 500;
        letter-spacing: -0.025em;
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

      /* Clean, purposeful data reveal animations */
      .bar {
        transform-origin: 0px ${baselineY}px;
        animation: barRise 0.55s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      @keyframes barRise {
        from { transform: scaleY(0); opacity: 0.25; }
        to   { transform: scaleY(1); opacity: 1; }
      }

      .lang-track {
        transform-origin: ${padX}px 223.5px;
        animation: trackReveal 0.85s cubic-bezier(0.22, 1, 0.36, 1) 0.25s both;
      }
      @keyframes trackReveal {
        from { transform: scaleX(0); opacity: 0.4; }
        to   { transform: scaleX(1); opacity: 1; }
      }

      @media (prefers-reduced-motion: reduce) {
        .bar, .lang-track { animation: none; }
      }
    </style>
  </defs>

  <!-- Flat matte architectural surface -->
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${t.bg}" stroke="${t.border}"/>

  <!-- Header -->
  <text x="${padX}" y="46" class="name">Abdullah Ansari <tspan class="handle" dx="4">ordinall</tspan></text>
  <text x="${width - padX}" y="45" text-anchor="end" class="site">ordinall.dev</text>
  <text x="${padX}" y="70" class="tagline">Technology-agnostic software engineer</text>

  <line x1="${padX}" y1="92" x2="${width - padX}" y2="92" stroke="${t.divider}" stroke-width="1"/>

  <!-- Metrics -->
  ${metricSvg}

  <!-- 52-Week Contributions -->
  <g>
    ${barsSvg}
  </g>

  <!-- Languages -->
  <g class="lang-track">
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

  console.log(`Generated profile SVGs in ${ASSETS_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
