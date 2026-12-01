import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  BRAND_ANCHORS,
  BRAND_SCALE_STEPS,
  CHART_LINE_COLORS,
  NEUTRAL_SCALE_STEPS,
  brandScale,
  chartGradient,
  contrastRatio,
  cssColorVars,
  hexToOklch,
  neutralScale,
  statefulColors
} from './color-tokens';

// 一致性断言直接读取源文件文本（SSR/单测安全，不依赖任何挂载的 DOM）。
const here = dirname(fileURLToPath(import.meta.url));
const readSource = (relative: string) => readFileSync(join(here, relative), 'utf8');

const HEX_RE = /^#[0-9a-f]{6}$/;

function extractRootBlock(css: string): string {
  const match = /:root\s*\{([^}]*)\}/.exec(css);
  if (!match) throw new Error('color-tokens test: :root block not found');
  return match[1];
}

function parseDeclarations(block: string): Record<string, string> {
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const declarations: Record<string, string> = {};
  for (const match of withoutComments.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
    declarations[match[1]] = match[2].trim();
  }
  return declarations;
}

/** 解析（至多一跳）`var(--x)` 别名；要求终点必须是同一 :root 内的字面量。 */
function resolveValue(raw: string, declarations: Record<string, string>): string {
  const alias = /^var\((--[a-zA-Z0-9-]+)\)$/.exec(raw);
  if (!alias) return raw;
  const target = declarations[alias[1]];
  if (target === undefined) throw new Error(`color-tokens test: 悬空引用 ${raw}`);
  if (/^var\(/.test(target)) throw new Error(`color-tokens test: 禁止多级跳转 ${raw}`);
  return target;
}

describe('color-tokens 品牌色阶 50–900（冷调青绿）', () => {
  it('深翡翠、孔雀绿和熔岩橘保持指定色值', () => {
    expect(brandScale[600]).toBe('#0f524c');
    expect(brandScale[500]).toBe('#1e7e74');
    expect(cssColorVars['--color-accent-lava']).toBe('#ff5a1f');
    expect(brandScale[700]).toBe(BRAND_ANCHORS.deep);
    expect(brandScale[900]).toBe(BRAND_ANCHORS.ink);
  });

  it('全部为 6 位 hex，明度单调递减且步距 ≥ 0.02', () => {
    const steps = BRAND_SCALE_STEPS.map((step) => hexToOklch(brandScale[step]).L);
    for (const step of BRAND_SCALE_STEPS) expect(brandScale[step]).toMatch(HEX_RE);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i - 1] - steps[i]).toBeGreaterThanOrEqual(0.02);
    }
  });

  it('色相保持冷调青绿（180°–192°）', () => {
    for (const step of BRAND_SCALE_STEPS) {
      const { C, H } = hexToOklch(brandScale[step]);
      expect(C).toBeLessThanOrEqual(0.14);
      expect(H).toBeGreaterThanOrEqual(180);
      expect(H).toBeLessThanOrEqual(192);
    }
  });
});

describe('color-tokens 石板灰中性色 0–950', () => {
  it('0 步为纯白（表面基色）', () => {
    expect(neutralScale[0]).toBe('#ffffff');
  });

  it('明度单调递减且步距 ≥ 0.015，冷调克制（C ≤ 0.045，H 230°–270°）', () => {
    const steps = NEUTRAL_SCALE_STEPS.map((step) => hexToOklch(neutralScale[step]).L);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i - 1] - steps[i]).toBeGreaterThanOrEqual(0.015);
    }
    for (const step of NEUTRAL_SCALE_STEPS) {
      const { C, H } = hexToOklch(neutralScale[step]);
      expect(C).toBeLessThanOrEqual(0.045);
      // 无彩色（纯白，C ≈ 0）的色相角无意义，不参与色相带检查
      if (C < 0.001) continue;
      expect(H).toBeGreaterThanOrEqual(230);
      expect(H).toBeLessThanOrEqual(270);
    }
  });
});

describe('color-tokens 语义色四态', () => {
  const families = Object.entries(statefulColors) as Array<
    [keyof typeof statefulColors, (typeof statefulColors)[keyof typeof statefulColors]]
  >;

  it('primary/success/info/warning/error 均提供 base/hover/pressed/disabled 且为 6 位 hex', () => {
    expect(families.map(([name]) => name)).toEqual(['primary', 'success', 'info', 'warning', 'error']);
    for (const [, color] of families) {
      for (const state of ['base', 'hover', 'pressed', 'disabled'] as const) {
        expect(color[state]).toMatch(HEX_RE);
      }
    }
  });

  it('品牌悬停提亮、语义悬停加深；按下比常态深，禁用提亮并降彩度', () => {
    for (const [name, color] of families) {
      const base = hexToOklch(color.base);
      const hover = hexToOklch(color.hover);
      const pressed = hexToOklch(color.pressed);
      const disabled = hexToOklch(color.disabled);
      expect(name === 'primary' ? hover.L - base.L : base.L - hover.L, name).toBeGreaterThan(0.01);
      expect(pressed.L, name).toBeLessThan(base.L);
      expect(hover.L - pressed.L, `${name} pressed 应比 hover 深`).toBeGreaterThan(0.01);
      expect(disabled.L - base.L, `${name} disabled 应比 base 亮`).toBeGreaterThan(0.05);
      expect(disabled.C, `${name} disabled 彩度过高`).toBeLessThanOrEqual(base.C * 0.4);
    }
  });

  it('语义四色的 hover/pressed 逐级降低彩度', () => {
    for (const [name, color] of families) {
      const base = hexToOklch(color.base);
      const hover = hexToOklch(color.hover);
      const pressed = hexToOklch(color.pressed);
      if (name === 'primary') continue;
      expect(base.C, `${name} base 彩度过高`).toBeLessThanOrEqual(0.2);
      expect(hover.C, `${name} hover 应较 base 降彩度`).toBeLessThan(base.C);
      expect(pressed.C, `${name} pressed 应较 hover 降彩度`).toBeLessThan(hover.C);
    }
  });

  it('WCAG 对比度：品牌锚点与正文灰达标', () => {
    expect(contrastRatio(brandScale[600], neutralScale[0])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(brandScale[700], neutralScale[0])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(brandScale[900], neutralScale[0])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(neutralScale[900], neutralScale[0])).toBeGreaterThanOrEqual(7);
    expect(contrastRatio(neutralScale[500], neutralScale[0])).toBeGreaterThanOrEqual(3);
    // 主色 hover 有意提亮，但白色按钮文字仍须清晰。
    for (const [name, color] of families) {
      const baseRatio = contrastRatio(color.base, neutralScale[0]);
      expect(contrastRatio(color.hover, neutralScale[0]), name).toBeGreaterThanOrEqual(name === 'primary' ? 4.5 : baseRatio);
      expect(contrastRatio(color.pressed, neutralScale[0]), name).toBeGreaterThanOrEqual(baseRatio);
    }
    // 语义四色全部为适度深色：对白底（即作普通文字色）与压白字均 ≥ 4.5:1
    for (const name of ['success', 'info', 'warning', 'error'] as const) {
      expect(contrastRatio(statefulColors[name].base, neutralScale[0]), name).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('color-tokens ↔ style.css :root 镜像一致性', () => {
  const styleCss = readSource('../style.css');
  const declared = parseDeclarations(extractRootBlock(styleCss));

  it('style.css :root 的每个 --color-* 都在 cssColorVars 清单中（无孤儿）', () => {
    for (const name of Object.keys(declared)) {
      if (!name.startsWith('--color-')) continue;
      expect(cssColorVars, name).toHaveProperty(name);
    }
  });

  it('cssColorVars 的每个变量都被声明且值一致（var() 别名解析一跳）', () => {
    for (const [name, expected] of Object.entries(cssColorVars)) {
      expect(declared, `style.css 缺少 ${name}`).toHaveProperty(name);
      expect(resolveValue(declared[name], declared), name).toBe(expected);
    }
  });

  it('别名引用（如 --color-primary: var(--color-brand-600)）指向清单内字面量', () => {
    for (const [name, raw] of Object.entries(declared)) {
      if (!/^var\(/.test(raw)) continue;
      expect(resolveValue(raw, declared), name).toMatch(HEX_RE);
    }
  });
});

describe('Tailwind :root 从同一色板引用', () => {
  const shadcnCss = readSource('./shadcn.css');
  const declared = parseDeclarations(extractRootBlock(shadcnCss));
  const styleDeclared = parseDeclarations(extractRootBlock(readSource('../style.css')));

  it('全部颜色 token 均为对共享 --color-* 源的单跳 var() 引用，映射符合设计', () => {
    const expected: Record<string, string> = {
      '--background': '--color-bg-canvas',
      '--foreground': '--color-neutral-900',
      '--card': '--color-neutral-0',
      '--card-foreground': '--color-neutral-900',
      '--primary': '--color-brand-600',
      '--primary-hover': '--color-brand-500',
      '--primary-active': '--color-brand-700',
      '--primary-subtle': '--color-brand-50',
      '--primary-subtle-border': '--color-brand-200',
      '--primary-foreground': '--color-neutral-0',
      '--secondary': '--color-neutral-100',
      '--secondary-foreground': '--color-neutral-900',
      '--muted': '--color-bg-subtle',
      '--muted-foreground': '--color-text-secondary',
      '--accent': '--color-neutral-100',
      '--accent-foreground': '--color-neutral-900',
      '--destructive': '--color-error',
      '--destructive-foreground': '--color-neutral-0',
      '--border': '--color-neutral-200',
      '--input': '--color-neutral-200',
      '--ring': '--color-brand-600'
    };
    expect(Object.keys(declared).sort()).toEqual([...Object.keys(expected), '--radius'].sort());
    for (const [name, sourceVar] of Object.entries(expected)) {
      expect(declared[name], name).toBe(`var(${sourceVar})`);
      // 引用必须在 style.css 的共享源中真实存在
      expect(styleDeclared, `${name} 引用的 ${sourceVar}`).toHaveProperty(sourceVar);
      expect(cssColorVars[sourceVar], sourceVar).toBeDefined();
    }
  });

  it(':root 中除 --radius 外不再出现裸 hex', () => {
    for (const [name, value] of Object.entries(declared)) {
      if (name === '--radius') continue;
      expect(value, name).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    }
  });

  it('按 theme、base、PrimeVue、components、utilities 的顺序加载样式层', () => {
    expect(shadcnCss).toContain('@import "tailwindcss/theme.css" layer(theme)');
    expect(shadcnCss).toContain('@import "tailwindcss/utilities.css" layer(utilities)');
    expect(shadcnCss).toContain('@layer theme, base, primevue, components, utilities');
    const imports = [...shadcnCss.matchAll(/@import\s+(["'][^"']+["'])/g)].map((m) => m[1]);
    expect(imports).toEqual([
      '"tailwindcss/theme.css"',
      '"tailwindcss/preflight.css"',
      '"tailwindcss/utilities.css"',
      '"tailwindcss-primeui"'
    ]);
  });
});

describe('Canvas/ECharts 真实 JS 色值', () => {
  it('8 色盘与品牌/语义色同源，首色即主色', () => {
    expect(CHART_LINE_COLORS.slice(0, 4)).toEqual([brandScale[600], brandScale[500], '#0284c7', BRAND_ANCHORS.lava]);
    expect(new Set(CHART_LINE_COLORS).size).toBe(8);
    for (const color of CHART_LINE_COLORS) expect(color).toMatch(HEX_RE);
    expect(contrastRatio(BRAND_ANCHORS.lava, neutralScale[0])).toBeGreaterThanOrEqual(3);
  });

  it('chartGradient 输出格式与既有 rgba 字面量一致', () => {
    expect(chartGradient(brandScale[600])).toEqual(['rgba(15, 82, 76, 0.4)', 'rgba(15, 82, 76, 0.05)']);
    expect(chartGradient('#a9c0e0')).toEqual(['rgba(169, 192, 224, 0.4)', 'rgba(169, 192, 224, 0.05)']);
  });
});

describe('App.vue 路由加载状态', () => {
  const appVue = readSource('../App.vue');

  it('使用共享表面色渲染路由加载遮罩', () => {
    expect(appVue).toContain('<ProgressSpinner');
    expect(appVue).toMatch(/\.route-loading\s*\{[^}]*background:[^;]*var\(--color-surface\)/);
  });
});
