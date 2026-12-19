<script setup lang="ts">
import type { DaylogSummaryEntry } from '@proj-airi/stage-ui/stores/memory-ops-auto'
import type { ConfirmationItem } from '@proj-airi/stage-ui/stores/memory-ops-confirm'
import type { LedgerEvent, MemoryOpsDebugSnapshot } from '@proj-airi/stage-ui/stores/memory-ops-debug'

import { errorMessageFrom } from '@moeru/std'
import { useMemoryOpsAutoStore, useMemoryOpsServerUrl } from '@proj-airi/stage-ui/stores/memory-ops-auto'
import { createEventStream, decideConfirmation, fetchPendingConfirmations, pairRunner } from '@proj-airi/stage-ui/stores/memory-ops-confirm'
import { memoryOpsDebugSnapshot } from '@proj-airi/stage-ui/stores/memory-ops-debug'
import { useAiriCardStore } from '@proj-airi/stage-ui/stores/modules/airi-card'
import { Alert, Button, Input, Skeleton } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const { activeCardId } = storeToRefs(useAiriCardStore())
const auto = useMemoryOpsAutoStore()
const serverUrl = useMemoryOpsServerUrl()
const pairingCode = ref('')
let requestVersion = 0

type Status = 'loading' | 'ready' | 'unavailable' | 'error'

const status = ref<Status>('loading')
const snapshot = ref<MemoryOpsDebugSnapshot>()
const daylogs = ref<DaylogSummaryEntry[]>([])
const errorMessage = ref('')
const runningDue = ref(false)

async function load() {
  status.value = 'loading'
  errorMessage.value = ''
  try {
    const next = activeCardId.value === '' ? undefined : await memoryOpsDebugSnapshot(activeCardId.value)
    snapshot.value = next
    status.value = next == null ? 'unavailable' : 'ready'
    daylogs.value = activeCardId.value === '' ? [] : await auto.daylogSummary(activeCardId.value)
  }
  catch (error) {
    errorMessage.value = errorMessageFrom(error) ?? ''
    status.value = 'error'
  }
}

/** 补跑固化：等效一次跨日 tick；面板只渲日期与条数，不渲 daylog 原文。 */
async function runDue() {
  if (activeCardId.value === '')
    return
  runningDue.value = true
  try {
    await auto.tick(activeCardId.value)
  }
  finally {
    runningDue.value = false
  }
  await load()
}

onMounted(load)
watch(activeCardId, load)

// slice-17：确认闸卡片（复用记忆服务地址；deny-by-default 决议落回程序侧闸）。
const confirmations = ref<ConfirmationItem[]>([])
const confirmLoading = ref(false)
const confirmError = ref('')
const decidingId = ref('')

async function loadConfirmations() {
  const version = ++requestVersion
  if (serverUrl.value.trim() === '') {
    confirmations.value = []
    confirmError.value = ''
    return
  }
  confirmLoading.value = true
  confirmError.value = ''
  try {
    const items = await fetchPendingConfirmations({ baseUrl: serverUrl.value })
    if (version === requestVersion)
      confirmations.value = items
  }
  catch (error) {
    if (version !== requestVersion)
      return
    confirmations.value = []
    confirmError.value = errorMessageFrom(error) ?? ''
  }
  finally {
    if (version === requestVersion)
      confirmLoading.value = false
  }
}

async function decide(item: ConfirmationItem, approved: boolean) {
  decidingId.value = item.id
  confirmError.value = ''
  try {
    await decideConfirmation({ baseUrl: serverUrl.value, id: item.id, approved })
    await loadConfirmations()
  }
  catch (error) {
    confirmError.value = errorMessageFrom(error) ?? ''
  }
  finally {
    decidingId.value = ''
  }
}

// slice-18：订阅服务端事件流，事件到达即重载待确认列表与面板。
type StreamStatus = 'off' | 'connecting' | 'open' | 'error'
const streamStatus = ref<StreamStatus>('off')
let eventStream: { close: () => void } | undefined

function connectStream() {
  eventStream?.close()
  eventStream = undefined
  if (serverUrl.value.trim() === '') {
    streamStatus.value = 'off'
    return
  }
  streamStatus.value = 'connecting'
  eventStream = createEventStream({
    baseUrl: serverUrl.value,
    handlers: {
      onOpen: () => { streamStatus.value = 'open' },
      onError: () => { streamStatus.value = 'error' },
      onEvent: () => {
        void loadConfirmations()
        void load()
      },
    },
  })
}

onMounted(() => {
  void loadConfirmations()
  connectStream()
})
function updatePairing(disconnect = false) {
  eventStream?.close()
  requestVersion++
  confirmations.value = []
  confirmError.value = ''
  confirmLoading.value = false
  streamStatus.value = 'off'
  try {
    pairRunner(serverUrl.value, disconnect ? '' : pairingCode.value)
    if (!disconnect) {
      void loadConfirmations()
      connectStream()
    }
  }
  catch {
    confirmError.value = t('settings.pages.modules.memory-ops.server-url.invalid')
  }
  finally {
    pairingCode.value = ''
  }
}

watch(serverUrl, () => updatePairing(true), { flush: 'sync' })
onBeforeUnmount(() => {
  eventStream?.close()
  eventStream = undefined
})

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

function eventDetail(event: LedgerEvent): string {
  const rest = { ...event } as Record<string, unknown>
  delete rest.ts
  delete rest.type
  const json = JSON.stringify(rest)
  return json.length > 140 ? `${json.slice(0, 140)}…` : json
}
</script>

<template>
  <div :class="['flex flex-col', 'gap-4', 'pb-8']">
    <Alert
      v-if="status === 'error'"
      tone="danger"
      :title="t('settings.pages.modules.memory-ops.error')"
    >
      <p :class="['text-sm']">
        {{ errorMessage }}
      </p>
      <Button size="sm" color="neutral" :label="t('settings.pages.modules.memory-ops.refresh')" @click="load" />
    </Alert>

    <template v-else>
      <div :class="['flex items-center justify-between']">
        <p :class="['text-sm text-neutral-500 dark:text-neutral-400']">
          {{ t('settings.pages.modules.memory-ops.description') }}
        </p>
        <div :class="['flex items-center gap-2']">
          <Button
            size="sm"
            color="neutral"
            :label="t('settings.pages.modules.memory-ops.run-due.label')"
            :loading="runningDue"
            :title="t('settings.pages.modules.memory-ops.run-due.hint')"
            @click="runDue"
          />
          <Button
            size="sm"
            color="neutral"
            :label="t('settings.pages.modules.memory-ops.refresh')"
            :loading="status === 'loading'"
            @click="load"
          />
        </div>
      </div>

      <!-- 记忆服务地址：留空=纯本地；配了先问 airi-runner，失败静默回退本地（slice-10） -->
      <section :class="['flex flex-col gap-1']">
        <label :class="['text-sm font-medium']" for="memory-ops-server-url">
          {{ t('settings.pages.modules.memory-ops.server-url.label') }}
        </label>
        <Input
          id="memory-ops-server-url"
          v-model="serverUrl"
          type="url"
          size="sm"
          :placeholder="t('settings.pages.modules.memory-ops.server-url.placeholder')"
        />
        <p :class="['text-xs text-neutral-500 dark:text-neutral-400']">
          {{ t('settings.pages.modules.memory-ops.server-url.hint') }}
        </p>
        <label for="runner-pairing-code" :class="['text-sm font-medium']">
          {{ t('settings.pages.modules.memory-ops.server-url.code') }}
        </label>
        <div :class="['flex flex-wrap items-center gap-2']">
          <Input id="runner-pairing-code" v-model="pairingCode" type="password" autocomplete="off" size="sm" @keydown.enter.prevent="updatePairing()" />
          <Button size="sm" color="neutral" :disabled="!pairingCode.trim() || !serverUrl.trim()" :label="t('settings.pages.modules.memory-ops.server-url.pair')" @click="updatePairing()" />
          <Button size="sm" color="neutral" :label="t('settings.pages.modules.memory-ops.server-url.disconnect')" @click="updatePairing(true)" />
        </div>
      </section>

      <!-- 待确认的外部操作：批准/拒绝落回程序侧确认闸（slice-17） -->
      <section :class="['flex flex-col gap-2']">
        <div :class="['flex items-center justify-between']">
          <h2 :class="['text-lg font-medium']">
            {{ t('settings.pages.modules.memory-ops.confirm.title') }}
          </h2>
          <div :class="['flex items-center gap-2']">
            <span v-if="serverUrl.trim() !== ''" :class="['text-xs text-neutral-500 dark:text-neutral-400']">
              {{ streamStatus === 'off' ? t('settings.pages.modules.memory-ops.server-url.off') : streamStatus === 'open' ? t('settings.pages.modules.memory-ops.confirm.live-open') : streamStatus === 'error' ? t('settings.pages.modules.memory-ops.confirm.live-error') : t('settings.pages.modules.memory-ops.confirm.live-connecting') }}
            </span>
            <Button
              size="sm"
              color="neutral"
              :label="t('settings.pages.modules.memory-ops.confirm.refresh')"
              :loading="confirmLoading"
              @click="loadConfirmations"
            />
          </div>
        </div>
        <p v-if="serverUrl.trim() === ''" :class="['text-sm text-neutral-500 dark:text-neutral-400']">
          {{ t('settings.pages.modules.memory-ops.confirm.need-server') }}
        </p>
        <div v-else-if="confirmError !== ''" :class="['rounded-xl bg-red-50 p-3 text-sm dark:bg-red-950/40']">
          {{ confirmError }}
        </div>
        <div v-else-if="confirmations.length === 0" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
          {{ t('settings.pages.modules.memory-ops.confirm.empty') }}
        </div>
        <div v-else :class="['flex flex-col gap-1']">
          <div
            v-for="item in confirmations"
            :key="item.id"
            :class="['rounded-lg bg-neutral-50 px-3 py-2 dark:bg-neutral-800', 'flex flex-col gap-1']"
          >
            <div :class="['flex items-center justify-between gap-2']">
              <span :class="['text-sm font-medium']">{{ item.toolName }}</span>
              <div :class="['flex gap-1']">
                <Button
                  size="sm"
                  color="neutral"
                  variant="primary"
                  :loading="decidingId === item.id"
                  @click="void decide(item, true)"
                >
                  {{ t('settings.pages.modules.memory-ops.confirm.approve') }}
                </Button>
                <Button
                  size="sm"
                  color="neutral"
                  variant="secondary"
                  :loading="decidingId === item.id"
                  @click="void decide(item, false)"
                >
                  {{ t('settings.pages.modules.memory-ops.confirm.deny') }}
                </Button>
              </div>
            </div>
            <code :class="['text-xs break-all text-neutral-500 dark:text-neutral-400']">{{ JSON.stringify(item.args) }}</code>
          </div>
        </div>
      </section>

      <div v-if="status === 'unavailable'" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
        {{ t('settings.pages.modules.memory-ops.unavailable') }}
      </div>

      <!-- 当日日志概览：仅日期与条数，聊天原文不上屏 -->
      <section v-if="daylogs.length > 0" :class="['flex flex-col gap-2']">
        <h2 :class="['text-lg font-medium']">
          {{ t('settings.pages.modules.memory-ops.daylog.title') }}
        </h2>
        <div :class="['flex flex-col gap-1']">
          <div
            v-for="entry in daylogs"
            :key="entry.date"
            :class="['rounded-lg bg-neutral-50 px-3 py-2 dark:bg-neutral-800', 'flex items-center justify-between']"
          >
            <span :class="['text-sm font-medium']">{{ entry.date }}</span>
            <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ t('settings.pages.modules.memory-ops.daylog.turns', { count: entry.turns }) }}</span>
          </div>
        </div>
      </section>

      <template v-else-if="status === 'ready' && snapshot != null">
        <!-- 账本事件尾部 -->
        <section :class="['flex flex-col gap-2']">
          <h2 :class="['text-lg font-medium']">
            {{ t('settings.pages.modules.memory-ops.events.title') }}
          </h2>
          <div v-if="snapshot.events.length === 0" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
            {{ t('settings.pages.modules.memory-ops.events.empty') }}
          </div>
          <div v-else :class="['flex flex-col gap-1']">
            <div
              v-for="(event, index) in snapshot.events"
              :key="`${event.ts}-${index}`"
              :class="['rounded-lg bg-neutral-50 px-3 py-2 dark:bg-neutral-800', 'flex flex-col gap-0.5']"
            >
              <div :class="['flex items-center gap-2']">
                <span :class="['text-sm font-medium']">{{ event.type }}</span>
                <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ formatTime(event.ts) }}</span>
              </div>
              <code v-if="eventDetail(event)" :class="['text-xs break-all text-neutral-500 dark:text-neutral-400']">{{ eventDetail(event) }}</code>
            </div>
          </div>
        </section>

        <!-- 热/冷事实 -->
        <section :class="['flex flex-col gap-2']">
          <h2 :class="['text-lg font-medium']">
            {{ t('settings.pages.modules.memory-ops.facts.title') }}
          </h2>
          <div v-if="snapshot.facts.length === 0" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
            {{ t('settings.pages.modules.memory-ops.facts.empty') }}
          </div>
          <div v-else :class="['flex flex-col gap-1']">
            <div
              v-for="fact in snapshot.facts"
              :key="fact.factId"
              :class="['rounded-lg bg-neutral-50 px-3 py-2 dark:bg-neutral-800', 'flex flex-col gap-1']"
            >
              <div :class="['flex items-center gap-2']">
                <span :class="['text-sm font-medium']">{{ fact.factId }}</span>
                <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ fact.category }}</span>
                <span
                  :class="[
                    'rounded-full px-2 py-0.5 text-xs',
                    fact.tier === 'hot' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
                  ]"
                >
                  {{ fact.tier === 'hot' ? t('settings.pages.modules.memory-ops.facts.hot') : t('settings.pages.modules.memory-ops.facts.cold') }}
                </span>
              </div>
              <p :class="['text-sm']">
                {{ fact.content }}
              </p>
              <p :class="['text-xs text-neutral-500 dark:text-neutral-400']">
                {{ t('settings.pages.modules.memory-ops.facts.strength', { strength: fact.strength.toFixed(2), effective: fact.effective.toFixed(2) }) }}
                ·
                {{ t('settings.pages.modules.memory-ops.facts.mentions', { count: fact.mentionCount }) }}
                ·
                {{ formatTime(fact.lastMentionedAt) }}
              </p>
            </div>
          </div>
        </section>

        <!-- 回避表 -->
        <section :class="['flex flex-col gap-2']">
          <h2 :class="['text-lg font-medium']">
            {{ t('settings.pages.modules.memory-ops.avoidance.title') }}
          </h2>
          <div v-if="snapshot.avoidance.length === 0" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
            {{ t('settings.pages.modules.memory-ops.avoidance.empty') }}
          </div>
          <div v-else :class="['flex flex-col gap-1']">
            <div
              v-for="entry in snapshot.avoidance"
              :key="`${entry.topic}-${entry.createdAt}`"
              :class="['rounded-lg bg-neutral-50 px-3 py-2 dark:bg-neutral-800', 'flex items-center gap-2']"
            >
              <span :class="['text-sm font-medium']">{{ entry.topic }}</span>
              <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ formatTime(entry.createdAt) }}</span>
            </div>
          </div>
        </section>

        <!-- 当前注入块 -->
        <section :class="['flex flex-col gap-2']">
          <h2 :class="['text-lg font-medium']">
            {{ t('settings.pages.modules.memory-ops.injection.title') }}
          </h2>
          <div v-if="snapshot.injectionBlock === ''" :class="['rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900']">
            {{ t('settings.pages.modules.memory-ops.injection.empty') }}
          </div>
          <pre
            v-else
            :class="[
              'rounded-xl bg-neutral-100 p-4 text-xs leading-relaxed',
              'dark:bg-neutral-900 whitespace-pre-wrap break-words',
              'font-mono',
            ]"
          >{{ snapshot.injectionBlock }}</pre>
        </section>
      </template>

      <!-- 首载骨架：贴近就绪后的两行块布局，避免落位跳动 -->
      <template v-else>
        <Skeleton v-for="row in 6" :key="row" :class="['h-16 w-full rounded-xl']" />
      </template>
    </template>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.memory-ops.title
  subtitleKey: settings.title
  icon: i-solar:clipboard-list-bold-duotone
  settingsEntry: false
  stageTransition:
    name: slide
</route>
