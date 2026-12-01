/**
 * PrimeVue 主题预设：在 Aura 之上只换"色板 + 字体 + 尺寸"，不动组件结构。
 *
 * - 色值全部来自 `color-tokens.ts`（brandScale / neutralScale / 语义色），这里不出现裸 hex，
 *   保证 PrimeVue 与 ECharts 共用一套色板。
 * - 只定制 light 色彩方案；深色模式（`darkModeSelector: '.app-dark'`）沿用 Aura 默认，
 *   本期不做深色。darkModeSelector 必须显式给类名，否则 Aura 默认跟随系统深色。
 * - 尺寸按设计稿走紧凑档：控件 30px 高、13px 字；表格行 ~36px；圆角 4/6/8px。
 *   Aura 没有定义的基础字号 token（inputtext.font.size 等）在 @primeuix/styles 里被引用，
 *   未定义时会回退继承，这里显式给值。
 */

import Aura from '@primeuix/themes/aura'
import { definePreset } from '@primeuix/themes'

import {
  CANVAS_COLOR,
  FOCUS_RING_COLOR,
  FONT_UI,
  ROW_HOVER_COLOR,
  brandScale,
  brandScale950,
  errorColor,
  infoColor,
  successColor,
  warningColor,
  neutralScale,
  primaryButtonColor,
  primaryColor,
  statusPalette
} from './color-tokens'

const BASE_FONT = '0.8125rem' // 13px
const SMALL_FONT = '0.75rem' // 12px
const LARGE_FONT = '0.9375rem' // 15px

// Message/Toast 使用 error，而 Tag/Badge 使用 danger。
function noticeTokens(tone: (typeof statusPalette)[keyof typeof statusPalette]) {
  return {
    ...tone,
    detailColor: tone.color,
    shadow: 'none',
    closeButton: { hoverBackground: tone.borderColor, focusRing: { color: tone.color, shadow: 'none' } },
    outlined: { color: tone.color, borderColor: tone.borderColor },
    simple: { color: tone.color }
  }
}

const notices = {
  info: noticeTokens(statusPalette.info),
  success: noticeTokens(statusPalette.success),
  warn: noticeTokens(statusPalette.warn),
  error: noticeTokens(statusPalette.danger)
}

const badgeColors = {
  primary: { background: brandScale[50], color: primaryColor.base },
  secondary: { background: neutralScale[100], color: neutralScale[600] },
  ...statusPalette,
  contrast: { background: neutralScale[900], color: neutralScale[0] }
}

function solidButton(tone: typeof primaryColor) {
  return {
    background: tone.base, hoverBackground: tone.hover, activeBackground: tone.pressed,
    borderColor: tone.base, hoverBorderColor: tone.hover, activeBorderColor: tone.pressed,
    color: neutralScale[0], hoverColor: neutralScale[0], activeColor: neutralScale[0],
    focusRing: { color: tone.base, shadow: 'none' }
  }
}

function subtleButton(tone: { background: string; borderColor: string; color: string }) {
  return { color: tone.color, borderColor: tone.borderColor, hoverBackground: tone.background, activeBackground: tone.borderColor }
}

const subtleSecondary = subtleButton({ background: neutralScale[100], borderColor: neutralScale[300], color: neutralScale[600] })
const subtleButtons = {
  info: subtleButton(statusPalette.info), success: subtleButton(statusPalette.success),
  warn: subtleButton(statusPalette.warn), danger: subtleButton(statusPalette.danger),
  secondary: subtleSecondary, plain: subtleSecondary
}

const baseOverrides = {
  primitive: {
    borderRadius: {
      none: '0',
      xs: '2px',
      sm: '4px',
      md: '6px',
      lg: '8px',
      xl: '10px'
    }
  },
  semantic: {
    transitionDuration: '0.11s',
    typography: {
      font: { family: FONT_UI },
      line: { height: '1.5' }
    },
    disabledOpacity: '0.5',
    focusRing: {
      width: '2px',
      style: 'solid',
      color: FOCUS_RING_COLOR,
      offset: '2px',
      shadow: 'none'
    },
    primary: {
      50: brandScale[50],
      100: brandScale[100],
      200: brandScale[200],
      300: brandScale[300],
      400: brandScale[400],
      500: brandScale[500],
      600: brandScale[600],
      700: brandScale[700],
      800: brandScale[800],
      900: brandScale[900],
      950: brandScale950
    },
    formField: {
      paddingX: '0.625rem',
      paddingY: '0.25rem',
      borderRadius: '{border.radius.md}',
      focusRing: {
        width: '0',
        style: 'none',
        color: 'transparent',
        offset: '0',
        shadow: 'none'
      },
      sm: { fontSize: SMALL_FONT, paddingX: '0.5rem', paddingY: '0.1875rem' },
      lg: { fontSize: LARGE_FONT, paddingX: '0.75rem', paddingY: '0.375rem' }
    },
    list: {
      padding: '0.25rem',
      gap: '2px',
      header: { padding: '0.5rem 0.75rem 0.25rem' },
      option: { padding: '0.375rem 0.625rem', borderRadius: '{border.radius.sm}' },
      optionGroup: { padding: '0.5rem 0.75rem', fontWeight: '600' }
    },
    colorScheme: {
      light: {
        surface: {
          0: neutralScale[0],
          50: neutralScale[50],
          100: neutralScale[100],
          200: neutralScale[200],
          300: neutralScale[300],
          400: neutralScale[400],
          500: neutralScale[500],
          600: neutralScale[600],
          700: neutralScale[700],
          800: neutralScale[800],
          900: neutralScale[900],
          950: neutralScale[950]
        },
        primary: {
          color: primaryColor.base,
          contrastColor: neutralScale[0],
          hoverColor: primaryColor.hover,
          activeColor: primaryColor.pressed
        },
        highlight: {
          background: brandScale[50],
          focusBackground: brandScale[100],
          color: brandScale[700],
          focusColor: brandScale[800]
        },
        text: {
          color: neutralScale[600],
          hoverColor: neutralScale[900],
          mutedColor: neutralScale[400],
          hoverMutedColor: neutralScale[600]
        },
        content: {
          background: neutralScale[0],
          hoverBackground: neutralScale[100],
          borderColor: neutralScale[200],
          color: neutralScale[600],
          hoverColor: neutralScale[900]
        },
        formField: {
          background: neutralScale[0],
          disabledBackground: neutralScale[100],
          filledBackground: neutralScale[50],
          filledHoverBackground: neutralScale[50],
          filledFocusBackground: neutralScale[50],
          borderColor: neutralScale[300],
          hoverBorderColor: neutralScale[400],
          focusBorderColor: primaryColor.base,
          invalidBorderColor: errorColor.base,
          color: neutralScale[600],
          disabledColor: neutralScale[400],
          placeholderColor: neutralScale[400],
          invalidPlaceholderColor: neutralScale[400],
          floatLabelColor: neutralScale[500],
          floatLabelFocusColor: primaryColor.base,
          floatLabelActiveColor: neutralScale[600],
          floatLabelInvalidColor: errorColor.base,
          iconColor: neutralScale[400],
          shadow: 'none'
        },
        mask: {
          background: 'rgba(23, 32, 43, 0.45)',
          color: neutralScale[200]
        },
        navigation: {
          item: {
            focusBackground: neutralScale[50],
            activeBackground: neutralScale[50],
            color: neutralScale[700],
            focusColor: neutralScale[900],
            activeColor: neutralScale[900],
            icon: {
              color: neutralScale[400],
              focusColor: neutralScale[500],
              activeColor: neutralScale[500]
            }
          },
          submenuLabel: {
            background: 'transparent',
            color: neutralScale[600]
          },
          submenuIcon: {
            color: neutralScale[400],
            focusColor: neutralScale[500],
            activeColor: neutralScale[500]
          }
        },
        overlay: {
          select: {
            background: neutralScale[0],
            borderColor: neutralScale[200],
            color: neutralScale[800]
          },
          popover: {
            background: neutralScale[0],
            borderColor: neutralScale[200],
            color: neutralScale[800]
          },
          modal: {
            background: neutralScale[0],
            borderColor: neutralScale[200],
            color: neutralScale[800]
          }
        }
      }
    }
  },
  components: {
    card: {
      root: {
        borderRadius: '{border.radius.lg}',
        shadow: `0 0 0 1px ${neutralScale[200]}, 0 1px 2px 0 rgba(23, 32, 43, 0.04)`
      },
      body: { padding: '1rem', gap: '0.75rem' },
      caption: { gap: '0.25rem' },
      title: { fontSize: '1rem', fontWeight: '600' }
    },
    datatable: {
      headerCell: { padding: '0.5rem 0.875rem', sm: { padding: '0.375rem 0.625rem' } },
      bodyCell: { padding: '0.5rem 0.875rem', sm: { padding: '0.375rem 0.625rem' } },
      footerCell: { padding: '0.5rem 0.875rem' },
      footer: { padding: '0.5rem 0.875rem' },
      colorScheme: {
        light: {
          root: { borderColor: neutralScale[200] },
          row: { hoverBackground: ROW_HOVER_COLOR, stripedBackground: neutralScale[50] }
        }
      }
    },
    tag: {
      root: {
        fontSize: SMALL_FONT,
        fontWeight: '500',
        padding: '0.125rem 0.5rem',
        gap: '0.375rem',
        borderRadius: '{border.radius.sm}',
        roundedBorderRadius: '{border.radius.md}'
      },
      colorScheme: { light: badgeColors }
    },
    message: {
      colorScheme: { light: notices },
      root: { borderRadius: '{border.radius.md}' },
      content: { padding: '0.625rem 0.875rem' },
      text: { fontSize: BASE_FONT, fontWeight: '500' }
    },
    toast: {
      colorScheme: { light: notices },
      root: { width: '22rem' },
      summary: { fontSize: BASE_FONT, fontWeight: '600' },
      detail: { fontSize: SMALL_FONT, fontWeight: '400' }
    },
    dialog: {
      root: { borderRadius: '{border.radius.xl}' },
      header: { padding: '1rem 1.25rem' },
      title: { fontSize: '1rem', fontWeight: '600' },
      content: { padding: '0 1.25rem 1.25rem' },
      footer: { padding: '0 1.25rem 1rem' }
    },
    drawer: {
      title: { fontSize: '1rem', fontWeight: '600' }
    },
    tabs: {
      tab: { padding: '0.625rem 0.875rem', fontWeight: '500' },
      tabpanel: { padding: '0.875rem 0 0 0' }
    },
    paginator: {
      root: { padding: '0.375rem 0.5rem', gap: '0.125rem' },
      navButton: { width: '1.875rem', height: '1.875rem' }
    },
    skeleton: {
      colorScheme: { light: { root: { background: neutralScale[100], animationBackground: 'rgba(255,255,255,0.6)' } } }
    },
    avatar: {
      root: { background: neutralScale[800], color: neutralScale[0], borderRadius: '{border.radius.sm}' }
    },
    badge: {
      root: { fontWeight: '500', fontSize: SMALL_FONT },
      colorScheme: { light: badgeColors }
    },
    toggleswitch: {
      root: {
        width: '2rem',
        height: '1.125rem',
        gap: '0.125rem'
      },
      handle: {
        size: '0.875rem'
      }
    }
  },
  css: `
    /* Aura 的 Tag/Badge 没有边框样式；使用各自 severity 的主题变量。 */
    ${(['tag', 'badge'] as const).flatMap(component =>
      Object.keys(statusPalette).map(severity =>
        `.p-${component}-${severity} { border: 1px solid var(--p-${component}-${severity}-border-color); }`
      )
    ).join('\n')}
    .p-message-info .p-message-icon { color: var(--p-message-info-icon-color); }
    .p-toast-message-info .p-toast-message-icon { color: var(--p-toast-info-icon-color); }
    .p-card-title { color: var(--color-text-primary); }
    .p-dialog-close-button.p-button,
    .p-dialog-close-button.p-button.p-button-icon-only,
    .p-drawer-close-button.p-button,
    .p-drawer-close-button.p-button.p-button-icon-only {
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
      border-radius: 6px;
      background: transparent;
      border-color: transparent;
      color: var(--color-neutral-500);
    }
    .p-dialog-close-button.p-button:hover,
    .p-dialog-close-button.p-button.p-button-icon-only:hover,
    .p-drawer-close-button.p-button:hover,
    .p-drawer-close-button.p-button.p-button-icon-only:hover {
      background: var(--color-neutral-100);
      border-color: transparent;
      color: var(--color-neutral-900);
    }
    .p-dialog-close-button .p-icon,
    .p-dialog-close-button svg,
    .p-drawer-close-button .p-icon,
    .p-drawer-close-button svg {
      width: 0.875rem;
      height: 0.875rem;
    }
    .p-component {
        font-variant-numeric: tabular-nums;
    }
    .p-toggleswitch {
      vertical-align: middle;
    }
    .p-button.p-button-icon-only {
      height: var(--p-button-icon-only-width);
      padding: 0;
    }
    .p-button.p-button-sm.p-button-icon-only {
      height: var(--p-button-sm-icon-only-width);
      padding: 0;
    }
    .p-button.p-button-lg.p-button-icon-only {
      height: var(--p-button-lg-icon-only-width);
      padding: 0;
    }
    .p-button-icon-only > svg {
      flex-shrink: 0;
    }
  `
}

/**
 * @primeuix/styles 的组件样式引用了一批 Aura 预设里没有定义的 token
 * （inputtext.font.size、datatable.body.cell.font.size、button.*.outlined 等），
 * 类型层只认 Aura 已有的键，所以这部分单独放行；键名以样式里的 dt('…') 为准。
 */
const extraTokens = {
  components: {
    button: {
      root: {
        fontSize: BASE_FONT,
        iconOnlyWidth: '1.875rem',
        sm: { fontSize: SMALL_FONT, iconOnlyWidth: '1.625rem' },
        lg: { fontSize: LARGE_FONT, iconOnlyWidth: '2.25rem' },
        label: { fontWeight: '500' },
        focusRing: { width: '2px', style: 'solid', offset: '2px' },
        raisedShadow: 'none'
      },
      colorScheme: {
        light: {
          root: {
            primary: solidButton(primaryButtonColor),
            info: solidButton(infoColor),
            success: solidButton(successColor),
            warn: solidButton(warningColor),
            danger: solidButton(errorColor),
            secondary: {
              background: neutralScale[100],
              hoverBackground: neutralScale[200],
              activeBackground: neutralScale[300],
              borderColor: neutralScale[200],
              hoverBorderColor: neutralScale[400],
              activeBorderColor: neutralScale[400],
              color: neutralScale[700],
              hoverColor: neutralScale[900],
              activeColor: neutralScale[900],
              focusRing: { color: neutralScale[500], shadow: 'none' }
            }
          },
          outlined: subtleButtons,
          text: subtleButtons
        }
      }
    },
    card: {
      subtitle: { fontSize: BASE_FONT, fontWeight: '400' }
    },
    datatable: {
      columnTitle: { fontSize: SMALL_FONT, fontWeight: '500' },
      colorScheme: {
        light: {
          headerCell: { background: neutralScale[100], color: neutralScale[600] },
          bodyCell: { fontSize: BASE_FONT, fontWeight: '400', borderColor: neutralScale[200] },
          sortIcon: { size: '0.75rem' }
        }
      }
    },
    tabs: {
      tab: { fontSize: BASE_FONT }
    },
    menu: {
      item: { label: { fontSize: BASE_FONT } }
    },
    inputtext: { root: { fontSize: BASE_FONT, fontWeight: '400' } },
    textarea: { root: { fontSize: BASE_FONT, fontWeight: '400' } },
    select: {
      root: { fontSize: BASE_FONT, fontWeight: '400' },
      option: { fontSize: BASE_FONT, fontWeight: '400' }
    },
    inputnumber: { root: { fontSize: BASE_FONT } },
    datepicker: { root: { fontSize: BASE_FONT } },
    autocomplete: { root: { fontSize: BASE_FONT } },
    multiselect: { root: { fontSize: BASE_FONT } }
  }
}

export const gatewayPreset = definePreset(
  Aura,
  baseOverrides,
  // 见 extraTokens 的说明：样式引用了类型里不存在的 token
  extraTokens as unknown as typeof Aura
)

/**
 * 解析 PrimeVue 许可 key：优先读取后端通过 `/api/public/runtime-config.js` 注入的运行时配置
 * （`PRIMEVUE_LICENSE`），再回退到构建期环境变量 `VITE_PRIMEVUE_LICENSE`（用于本地开发）。
 */
export function resolvePrimeVueLicense(
  runtimeConfig = typeof window !== 'undefined' ? window.__LLM_GATEWAY_RUNTIME_CONFIG__ : undefined,
  envLicense = import.meta.env.VITE_PRIMEVUE_LICENSE
): string | undefined {
  const runtimeLicense = runtimeConfig?.primeVueLicense?.trim()
  if (runtimeLicense) return runtimeLicense
  const buildLicense = envLicense?.trim()
  return buildLicense || undefined
}

/**
 * PrimeVue 插件配置：必须显式关闭"跟随系统深色"，并用 CSS layer 让 Tailwind 工具类能覆盖组件样式。
 * 许可 key 优先从后端运行时配置（`PRIMEVUE_LICENSE`）读取，未配置时回退到 `VITE_PRIMEVUE_LICENSE`，不进源码。
 */
export const primeVueConfig = {
  license: resolvePrimeVueLicense(),
  ripple: false,
  inputVariant: 'outlined' as const,
  theme: {
    preset: gatewayPreset,
    options: {
      darkModeSelector: '.app-dark',
      cssLayer: {
        name: 'primevue',
        order: 'theme, base, primevue, components, utilities'
      }
    }
  },
  zIndex: {
    modal: 1100,
    overlay: 1000,
    menu: 1000,
    tooltip: 1200
  }
}

/** 页面画布底色，供 body 使用（与 color-tokens 同源）。 */
export const pageCanvasColor = CANVAS_COLOR
