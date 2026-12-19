<script setup lang="ts">
import type { IntimacyLevel } from '@proj-airi/stage-ui/stores/intimacy'

import { LEVEL_TARGET_DAYS, useIntimacyStore } from '@proj-airi/stage-ui/stores/intimacy'
import { Button, Progress } from '@proj-airi/ui'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

const props = defineProps<{
  /** 台上角色的 persona id，与 chat.ts personaOf 的兜底同源（activeCardId）。 */
  persona: string
}>()

const { t } = useI18n()
const intimacy = useIntimacyStore()
const open = ref(false)

const levels: IntimacyLevel[] = ['L1', 'L2', 'L3']
const projection = computed(() => intimacy.projections[props.persona])
const level = computed<IntimacyLevel>(() => projection.value?.level ?? 'L1')
const days = computed(() => projection.value?.days ?? 0)
const pending = computed(() => projection.value?.pending ?? null)
const progress = computed(() => Math.min(100, Math.round((days.value / LEVEL_TARGET_DAYS) * 100)))

onMounted(() => void intimacy.refresh(props.persona))
watch(() => props.persona, persona => void intimacy.refresh(persona))
// 打开面板时从账本再拉一次，跨窗口的变化即时可见。
watch(open, (value) => {
  if (value)
    void intimacy.refresh(props.persona)
})

async function pick(to: IntimacyLevel) {
  await intimacy.setLevel(props.persona, to)
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        size="sm"
        color="neutral"
        shape="rounded"
        :outline="false"
        icon="i-solar:heart-bold-duotone"
        :class="['backdrop-blur-md', 'shadow-sm']"
        :aria-label="t('stage.intimacy.title')"
      >
        {{ t(`stage.intimacy.level-name.${level}`) }}
        <span :class="['ml-1.5 text-neutral-500 dark:text-neutral-400']">{{ days }}</span>
        <span v-if="pending" :class="['ml-1.5 h-1.5 w-1.5 rounded-full', 'bg-primary-500']" :aria-label="t('stage.intimacy.pending-title')" />
      </Button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        side="bottom"
        align="end"
        :side-offset="8"
        :collision-padding="8"
        :class="[
          'z-50 w-84 max-w-[calc(100vw-1rem)] rounded-2xl outline-none shadow-lg backdrop-blur-md',
          'bg-neutral-100/90 dark:bg-neutral-800/90',
        ]"
      >
        <div :class="['flex flex-col gap-3 p-4']">
          <div :class="['flex items-baseline justify-between']">
            <span :class="['text-base font-medium']">{{ t(`stage.intimacy.level-name.${level}`) }}</span>
            <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ level }}</span>
          </div>
          <div>
            <Progress :progress="progress" size-class="h-1.5" />
            <p :class="['mt-1 text-xs text-neutral-500 dark:text-neutral-400']">
              {{ t('stage.intimacy.days-count', { days, target: LEVEL_TARGET_DAYS }) }}
            </p>
          </div>
          <p :class="['rounded-lg bg-neutral-200/60 px-3 py-2 text-sm dark:bg-neutral-900/60']">
            {{ t(`stage.intimacy.permissions.${level}`) }}
          </p>
          <div v-if="pending" :class="['flex flex-col gap-2 rounded-lg bg-primary-100/70 px-3 py-2 dark:bg-primary-900/40']">
            <span :class="['text-sm']">{{ t('stage.intimacy.pending-title') }}</span>
            <div :class="['flex gap-1']">
              <Button size="sm" color="neutral" variant="primary" @click="void intimacy.confirmLevel(persona)">
                {{ t('stage.intimacy.pending-confirm', { to: t(`stage.intimacy.level-name.${pending.to}`) }) }}
              </Button>
              <Button size="sm" color="neutral" variant="secondary" @click="void intimacy.dismissPending(persona)">
                {{ t('stage.intimacy.pending-dismiss') }}
              </Button>
            </div>
          </div>
          <div :class="['flex flex-col gap-1.5']">
            <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ t('stage.intimacy.change-level') }}</span>
            <div :class="['flex gap-1']">
              <Button
                v-for="option in levels"
                :key="option"
                size="sm"
                color="neutral"
                :variant="option === level ? 'primary' : 'secondary'"
                @click="pick(option)"
              >
                {{ t(`stage.intimacy.level-name.${option}`) }}
              </Button>
            </div>
          </div>
          <RouterLink
            to="/settings/memory-ops"
            :class="['w-fit text-sm text-primary-500 hover:underline dark:text-primary-400']"
          >
            {{ t('stage.intimacy.debug') }}
          </RouterLink>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
