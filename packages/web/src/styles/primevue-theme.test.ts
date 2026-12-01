import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Aura from '@primeuix/themes/aura';
import { gatewayPreset, primeVueConfig, resolvePrimeVueLicense } from './primevue-theme';
import {
  FONT_UI,
  brandScale,
  brandScale950,
  errorColor,
  neutralScale,
  primaryButtonColor
} from './color-tokens';

const source = readFileSync(new URL('./primevue-theme.ts', import.meta.url), 'utf8');
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// 预设是深嵌套的 token 对象，测试里按宽松索引读取
type Loose = Record<string, any>;
const preset = gatewayPreset as unknown as Loose;
const aura = Aura as unknown as Loose;

describe('PrimeVue 预设从 color-tokens 取色', () => {
  const semantic = preset.semantic as Loose;
  const light = semantic.colorScheme.light;

  it('主色阶 50–950 与 brandScale / brandScale950 逐级一致', () => {
    const primary = semantic.primary;
    expect(Object.keys(primary)).toEqual(['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']);
    for (const step of [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const) {
      expect(primary[String(step)]).toBe(brandScale[step]);
    }
    expect(primary['950']).toBe(brandScale950);
  });

  it('light 表面灰阶 0–950 与 neutralScale 逐级一致，文字色映射到设计稿的档位', () => {
    for (const step of [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const) {
      expect(light.surface[String(step)]).toBe(neutralScale[step]);
    }
    expect(light.text.color).toBe(neutralScale[600]);
    expect(light.text.mutedColor).toBe(neutralScale[400]);
    expect(light.formField.placeholderColor).toBe(neutralScale[400]);
    expect(light.primary.color).toBe(brandScale[600]);
    expect(light.formField.focusBorderColor).toBe(brandScale[600]);
    expect(light.formField.invalidBorderColor).toBe(errorColor.base);
  });

  it('实心主按钮的背景与边框跟随品牌三态，前景保持白色', () => {
    const button = preset.components.button.colorScheme.light.root.primary;
    expect(button.background).toBe(primaryButtonColor.base);
    expect(button).toMatchObject({
      background: '#0f524c', hoverBackground: '#1e7e74', activeBackground: '#083e39',
      borderColor: '#0f524c', hoverBorderColor: '#1e7e74', activeBorderColor: '#083e39',
      color: '#ffffff', hoverColor: '#ffffff', activeColor: '#ffffff'
    });
  });

  it.each([
    ['info', 'info', '#f2f9f8', '#bde0db', '#245c59', '#0f524c'],
    ['success', 'success', '#f3f7f5', '#c8dad2', '#047857', '#047857'],
    ['warn', 'warn', '#fff4ee', '#ffcbb6', '#a13a16', '#a13a16'],
    ['danger', 'error', '#fef2f2', '#fecaca', '#b91c1c', '#b91c1c']
  ])('%s 标签和通知具有一致的背景、边框与文字', (severity, notice, background, borderColor, color, iconColor) => {
    for (const component of ['tag', 'badge']) {
      expect(preset.components[component].colorScheme.light[severity]).toMatchObject({ background, borderColor, color });
    }
    for (const component of ['message', 'toast']) {
      expect(preset.components[component].colorScheme.light[notice]).toMatchObject({ background, borderColor, color, iconColor });
    }
  });

  it('字体栈与 token 文件一致，且覆盖了 Aura 的绿色默认值', () => {
    expect(semantic.typography.font.family).toBe(FONT_UI);
    expect(semantic.primary['500']).not.toBe(aura.semantic.primary['500']);
    expect(JSON.stringify(semantic.primary)).not.toContain(aura.semantic.primary['500']);
  });

  it('主题源码里不出现裸 hex（颜色只能来自 token）', () => {
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('ToggleSwitch 使用紧凑尺寸 token，且修复小/大号 icon-only 按钮的内边距覆盖', () => {
    expect(preset.components.toggleswitch).toMatchObject({
      root: { width: '2rem', height: '1.125rem', gap: '0.125rem' },
      handle: { size: '0.875rem' }
    });
    expect(preset.css).toContain('.p-button.p-button-sm.p-button-icon-only');
    expect(preset.css).toContain('.p-button.p-button-lg.p-button-icon-only');
    expect(preset.css).toContain('padding: 0');
    expect(preset.css).toContain('.p-button-icon-only > svg');
  });
});

describe('PrimeVue 插件配置', () => {
  it('显式指定 darkModeSelector，避免跟随系统深色', () => {
    expect(primeVueConfig.theme.options.darkModeSelector).toBe('.app-dark');
  });

  it('启用 CSS layer 且排在 base 之后、utilities 之前，让 Tailwind 工具类能覆盖组件样式', () => {
    const layer = primeVueConfig.theme.options.cssLayer as { name: string; order: string };
    expect(layer.name).toBe('primevue');
    expect(layer.order.split(/\s*,\s*/)).toEqual(['theme', 'base', 'primevue', 'components', 'utilities']);
  });

  it('关闭 ripple、输入框用 outlined 变体', () => {
    expect(primeVueConfig.ripple).toBe(false);
    expect(primeVueConfig.inputVariant).toBe('outlined');
  });

  it('许可 key 优先从运行时配置读取，其次回退环境变量，源码里不落盘', () => {
    expect(resolvePrimeVueLicense({ primeVueLicense: 'runtime-key' }, 'build-key')).toBe('runtime-key');
    expect(resolvePrimeVueLicense({ primeVueLicense: '  ' }, 'build-key')).toBe('build-key');
    expect(resolvePrimeVueLicense(undefined, 'build-key')).toBe('build-key');
    expect(resolvePrimeVueLicense(undefined, '  ')).toBeUndefined();
    expect(primeVueConfig.license).toBe(resolvePrimeVueLicense());
    expect(code).toContain('import.meta.env.VITE_PRIMEVUE_LICENSE');
    expect(code).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
  });
});
