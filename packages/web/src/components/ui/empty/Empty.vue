<script setup lang="ts">
import type { PrimitiveProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import type { EmptyVariants } from "."
import { computed, useSlots } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { cn } from "cn"
import { Primitive } from "reka-ui"
import { emptyVariants } from "."

/*
 * 本地空状态默认展示描述与 extra 操作区，不带装饰图标。
 * 描述支持 description prop 或默认插槽（插槽优先）。
 * 可通过 #icon 插槽提供自定义装饰，show-icon=false 时隐藏。
 */
const props = withDefaults(
  defineProps<
    PrimitiveProps & {
      /** 描述文本；默认插槽存在时优先渲染插槽 */
      description?: string
      /** 是否展示 #icon 插槽提供的装饰 */
      showIcon?: boolean
      size?: EmptyVariants["size"]
      class?: HTMLAttributes["class"]
    }
  >(),
  { showIcon: true, as: "div" },
)

const slots = useSlots()
const delegatedProps = reactiveOmit(props, "class", "description", "showIcon", "size")

const hasDescription = computed(() => Boolean(props.description || slots.default))
const hasExtra = computed(() => Boolean(slots.extra))
</script>

<template>
  <Primitive
    data-slot="empty"
    :class="cn(emptyVariants({ size }), props.class)"
    v-bind="delegatedProps"
  >
    <div
      v-if="props.showIcon && slots.icon"
      data-slot="empty-icon"
      aria-hidden="true"
      class="mb-4 leading-none opacity-80 empty:hidden [&_svg:not([class*='size-'])]:size-[1em]"
    >
      <slot name="icon" />
    </div>
    <div
      v-if="hasDescription"
      data-slot="empty-description"
      class="mt-0 leading-relaxed transition-colors"
    >
      <slot>{{ props.description }}</slot>
    </div>
    <div
      v-if="hasExtra"
      data-slot="empty-extra"
      class="mt-4 flex items-center justify-center gap-2"
    >
      <slot name="extra" />
    </div>
  </Primitive>
</template>
