<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { computed, useSlots } from "vue"
import { cn } from "cn"
import { cva } from "class-variance-authority"
import { Primitive } from "reka-ui"

/*
 * 本地分隔线，支持内联文本。
 * 横向渲染 role="separator" 的 flex 容器，
 * 无标题时一条整行 1px 细线，有标题时为 线-标题-线 布局，
 * title-placement 控制标题停靠（left 时前导线固定 28px）。
 *
 * 使用行内样式保留默认上下 24px 间距；调用方可通过内联 style 覆盖。
 */
const props = withDefaults(
  defineProps<{
    titlePlacement?: "left" | "center" | "right"
    dashed?: boolean
    vertical?: boolean
    class?: HTMLAttributes["class"]
  }>(),
  { titlePlacement: "center" },
)

const dividerVariants = cva("relative", {
  variants: {
    orientation: {
      horizontal: "flex w-full items-center box-border text-base text-foreground",
      vertical: "inline-block h-[1em] w-px align-middle bg-border mx-2 text-base",
    },
  },
})

const slots = useSlots()
const hasTitle = computed(() => !props.vertical && Boolean(slots.default))

const lineStyleClass = computed(() =>
  props.dashed
    ? "h-0 border-t border-dashed border-border bg-transparent"
    : "h-px bg-border",
)

const leftLineClass = computed(() =>
  cn(
    "m-0 grow border-0",
    lineStyleClass.value,
    hasTitle.value && props.titlePlacement === "left" && "w-7 grow-0",
  ),
)

const rightLineClass = computed(() =>
  cn(
    "m-0 grow border-0",
    lineStyleClass.value,
    props.titlePlacement === "right" && "w-7 grow-0",
  ),
)
</script>

<template>
  <Primitive
    v-if="vertical"
    role="separator"
    aria-orientation="vertical"
    data-slot="divider"
    :class="cn(dividerVariants({ orientation: 'vertical' }), props.class)"
  />
  <Primitive
    v-else
    role="separator"
    data-slot="divider"
    :class="cn(dividerVariants({ orientation: 'horizontal' }), props.class)"
    :style="{ marginTop: '24px', marginBottom: '24px' }"
  >
    <div
      data-slot="divider-line"
      :class="leftLineClass"
    />
    <div
      v-if="hasTitle"
      data-slot="divider-title"
      class="mx-3 flex items-center whitespace-nowrap font-medium"
    >
      <slot />
    </div>
    <div
      v-if="hasTitle"
      data-slot="divider-line"
      :class="rightLineClass"
    />
  </Primitive>
</template>
