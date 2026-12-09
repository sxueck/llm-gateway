<template>
  <Accordion v-model:value="openEvents" multiple lazy>
    <AccordionPanel
      v-for="event in events"
      :key="event.seq"
      :value="event.seq"
      class="event-row"
      :data-event-seq="event.seq"
    >
      <div class="event-line">
        <span class="event-dot" :class="eventSeverity(event.type)" aria-hidden="true" />
        <Tag :value="event.type" :severity="eventSeverity(event.type)" rounded />
        <span class="event-summary">{{ eventSummary(event) }}</span>
        <span class="event-time">{{ formatEventTime(event.created_at) }}</span>
      </div>
      <AccordionHeader class="event-trigger">
        <code class="event-seq">#{{ event.seq }}</code>
        {{ t("agentRunDetail.payload") }}
      </AccordionHeader>
      <AccordionContent
        class="event-payload"
        :pt="{ content: { style: { padding: 0, background: 'transparent' } } }"
      >
        <pre data-slot="event-payload-json" class="payload-json">{{
          JSON.stringify(event.payload, null, 2)
        }}</pre>
      </AccordionContent>
    </AccordionPanel>
  </Accordion>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import Accordion from "primevue/accordion";
import AccordionContent from "primevue/accordioncontent";
import AccordionHeader from "primevue/accordionheader";
import AccordionPanel from "primevue/accordionpanel";
import Tag from "primevue/tag";
import type { AgentRunEvent } from "@/api/config";

const props = defineProps<{ events: AgentRunEvent[]; defaultOpen?: boolean }>();
const { t } = useI18n();
const openEvents = ref(props.defaultOpen ? props.events.map((event) => event.seq) : []);

function eventSeverity(type: string): "secondary" | "info" | "success" | "warn" | "danger" {
  if (type.startsWith("tool.") || type === "run.cancelled") return "warn";
  if (type === "model.completed" || type === "run.completed") return "success";
  if (type === "run.failed") return "danger";
  if (type === "run.queued") return "secondary";
  return "info";
}

function eventSummary(event: AgentRunEvent): string {
  const p = event.payload ?? {};
  switch (event.type) {
    case "run.queued":
    case "run.started":
      return typeof p.plugin === "string" ? p.plugin : "";
    case "source.resolved":
      return [p.source_type, p.snapshot_id]
        .filter((v) => v !== null && v !== undefined && v !== "")
        .map(String)
        .join(" · ");
    case "worker.started":
      return typeof p.executor === "string" ? p.executor : "";
    case "model.completed":
      return `turn ${String(p.turn ?? "?")} · ↑${formatNumber(
        Number(p.prompt_tokens ?? 0),
      )} ↓${formatNumber(Number(p.completion_tokens ?? 0))}`;
    default: {
      const entries = Object.entries(p)
        .filter(
          ([, v]) =>
            typeof v === "string" ||
            typeof v === "number" ||
            typeof v === "boolean",
        )
        .slice(0, 3)
        .map(([k, v]) => `${k}: ${String(v)}`);
      return entries.join(" · ");
    }
  }
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

function formatEventTime(value: number): string {
  const d = new Date(value);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}
</script>

<style scoped>
.event-row {
  padding: 10px 0;
  border: 0;
}
.event-row + .event-row {
  border-top: 1px dashed var(--color-neutral-200);
}
.event-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 4px;
}
.event-trigger {
  align-self: flex-start;
  gap: 4px;
  margin-left: 16px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 400;
}
.event-trigger:hover {
  background: var(--color-neutral-100);
}
.event-trigger:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.event-dot {
  flex: 0 0 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-neutral-300);
}
.event-dot.info {
  background: var(--color-info);
}
.event-dot.success {
  background: var(--color-success);
}
.event-dot.warn {
  background: var(--color-warning);
}
.event-dot.danger {
  background: var(--color-error);
}
.event-summary {
  font-size: 12px;
  color: var(--color-neutral-700);
  word-break: break-all;
}
.event-time {
  margin-left: auto;
  font-size: 12px;
  color: var(--color-neutral-700);
  white-space: nowrap;
}
.event-seq {
  font-size: 11px;
  color: var(--color-neutral-700);
}
.event-payload {
  grid-template-columns: minmax(0, 1fr);
  margin: 4px 0 0 16px;
  overflow: hidden;
}
.payload-json {
  margin: 0;
  padding: 10px;
  background: var(--color-neutral-50);
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.6;
  overflow-x: auto;
}
</style>
