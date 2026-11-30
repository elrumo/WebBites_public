<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="panel"
      class="wb-ai"
      :style="position"
      role="dialog"
      :aria-label="$t('editor.ai.label')"
      @keydown="onKeydown"
    >
      <!-- ── Answer, as it is written ───────────────────────────────── -->
      <div v-if="showAnswer" ref="answer" class="wb-ai__result" aria-live="polite">
        <div ref="preview" class="wb-ai__preview" :class="{ 'is-streaming': phase === 'streaming' }" />
      </div>

      <div v-else-if="phase === 'error'" class="wb-ai__error" role="alert">
        <UIcon :name="errorKind === 'quota' ? 'i-lucide-sparkles' : 'i-lucide-circle-alert'" class="shrink-0" />
        <div class="min-w-0">
          <p class="wb-ai__error-title">
            {{ errorKind === 'quota' ? $t('editor.ai.errors.quota_title') : errorMessage }}
          </p>
          <p v-if="errorKind === 'quota'" class="wb-ai__error-text">{{ errorMessage }}</p>
        </div>
      </div>

      <!-- ── Prompt ─────────────────────────────────────────────────── -->
      <form class="wb-ai__prompt" :class="{ 'is-busy': phase === 'streaming' }" @submit.prevent="submitPrompt">
        <span class="wb-ai__spark" :class="{ 'is-busy': phase === 'streaming' }">
          <UIcon name="i-lucide-sparkles" />
        </span>
        <span v-if="draftKind" class="wb-ai__chip">
          {{ $t(`editor.ai.drafts.${draftKind}`) }}
          <button type="button" class="wb-ai__chip-x" :aria-label="$t('common.close')" @click="clearDraft">
            <UIcon name="i-lucide-x" />
          </button>
        </span>
        <input
          ref="input"
          v-model="prompt"
          type="text"
          class="wb-ai__input"
          autocomplete="off"
          :placeholder="phase === 'streaming' ? $t('editor.ai.writing') : placeholder"
          :aria-label="placeholder"
          :disabled="phase === 'streaming'"
          @keydown.down.prevent="focusAction(0)"
          @keydown.backspace="onBackspace"
        >
        <button
          v-if="phase === 'streaming'"
          type="button"
          class="wb-ai__send wb-ai__send--stop"
          :aria-label="$t('editor.ai.stop')"
          @click="stop"
        >
          <UIcon name="i-lucide-square" />
        </button>
        <button
          v-else
          type="submit"
          class="wb-ai__send"
          :aria-label="$t('editor.ai.send')"
          :disabled="!prompt.trim()"
        >
          <UIcon name="i-lucide-arrow-up" />
        </button>
      </form>

      <!-- ── Actions ────────────────────────────────────────────────── -->
      <div v-if="phase !== 'streaming'" ref="actions" class="wb-ai__actions" role="menu">
        <!-- Leaving with an answer nobody kept asks first, as Notion does. -->
        <template v-if="confirmDiscard">
          <p class="wb-ai__confirm">{{ $t('editor.ai.discard_confirm') }}</p>
          <button type="button" class="wb-ai__action wb-ai__action--danger" role="menuitem" @click="close()">
            <UIcon name="i-lucide-trash-2" />
            <span>{{ $t('editor.ai.result.discard') }}</span>
          </button>
          <button type="button" class="wb-ai__action" role="menuitem" @click="keepAnswer">
            <UIcon name="i-lucide-undo-2" />
            <span>{{ $t('editor.ai.keep') }}</span>
          </button>
        </template>

        <template v-else-if="phase === 'result'">
          <button
            v-for="item in resultActions"
            :key="item.id"
            type="button"
            class="wb-ai__action"
            :class="{ 'wb-ai__action--primary': item.primary }"
            role="menuitem"
            @click="item.onSelect()"
          >
            <UIcon :name="item.icon" />
            <span>{{ item.label }}</span>
            <kbd v-if="item.primary" class="wb-ai__kbd">{{ modKey }}↵</kbd>
          </button>
        </template>

        <template v-else-if="phase === 'error'">
          <button
            v-if="errorKind === 'quota' && showUpgrade"
            type="button"
            class="wb-ai__action wb-ai__action--primary"
            role="menuitem"
            @click="upgrade"
          >
            <UIcon name="i-lucide-sparkles" />
            <span>{{ $t('editor.ai.usage.upgrade') }}</span>
          </button>
          <button v-if="errorKind !== 'quota' && lastRequest" type="button" class="wb-ai__action" role="menuitem" @click="retry">
            <UIcon name="i-lucide-refresh-cw" />
            <span>{{ $t('editor.ai.result.retry') }}</span>
          </button>
          <button type="button" class="wb-ai__action" role="menuitem" @click="close()">
            <UIcon name="i-lucide-x" />
            <span>{{ $t('common.close') }}</span>
          </button>
        </template>

        <template v-else-if="submenu">
          <button type="button" class="wb-ai__action wb-ai__action--back" role="menuitem" @click="setSubmenu(null)">
            <UIcon name="i-lucide-chevron-left" />
            <span>{{ submenu.title }}</span>
          </button>
          <button
            v-for="option in submenu.options"
            :key="option.id"
            type="button"
            class="wb-ai__action"
            role="menuitem"
            @click="option.onSelect()"
          >
            <span class="wb-ai__action-pad" />
            <span>{{ option.label }}</span>
          </button>
        </template>

        <!-- With a template chosen, the list waits for its topic. -->
        <p v-else-if="draftKind" class="wb-ai__hint">{{ $t('editor.ai.draft_hint') }}</p>

        <template v-else>
          <div v-for="group in visibleGroups" :key="group.id" class="wb-ai__group">
            <p class="wb-ai__group-heading">{{ $t(`editor.ai.groups.${group.id}`) }}</p>
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="wb-ai__action"
              role="menuitem"
              :disabled="item.disabled"
              @click="item.onSelect()"
            >
              <UIcon :name="item.icon" />
              <span>{{ item.label }}</span>
              <UIcon v-if="item.submenu" name="i-lucide-chevron-right" class="wb-ai__chevron" />
            </button>
          </div>
          <p v-if="prompt.trim() && !visibleGroups.length" class="wb-ai__hint">
            {{ $t('editor.ai.ask_hint') }}
          </p>
        </template>
      </div>

      <!-- ── Allowance ──────────────────────────────────────────────── -->
      <footer class="wb-ai__footer">
        <span class="truncate">{{ $t('editor.ai.disclaimer') }}</span>
        <button
          v-if="usage"
          type="button"
          class="wb-ai__usage"
          :class="{ 'is-low': usage.remaining <= Math.max(3, usage.limit * 0.1) }"
          :disabled="!showUpgrade"
          @click="upgrade"
        >
          {{ usage.remaining > 0
            ? $t('editor.ai.usage.left', { remaining: formatCount(usage.remaining), limit: formatCount(usage.limit) })
            : $t('editor.ai.usage.none_left') }}
        </button>
      </footer>
    </div>
  </Teleport>
</template>

<script>
  import { ref as moduleRef } from 'vue'

  // One allowance per account, however many editors are open: read it once
  // and keep it current from each answer.
  const sharedUsage = moduleRef(null)
  const sharedLimits = moduleRef({ maxInputChars: 6000, maxContextChars: 6000 })
  let usageRequested = false
</script>

<script setup>
  import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { DOMSerializer } from '@tiptap/pm/model'
  import { useStore } from '~/stores/myStore'
  import { aiTextToBlocks, aiTextToContent, cleanPartialAiText } from '~/utils/aiText'
  import { getAiTarget } from './extensions/AiTarget'

  /**
   * The editor's AI mode, modelled on Notion AI.
   *
   * Opened on a selection (the bubble's "Ask AI", ⌘J) it edits or reviews
   * that text; opened on a caret ("/ai", Space on an empty line, ⌘J) it
   * writes there — continuing, working from the whole note, or drafting from
   * a template. The answer streams in as it is written, is previewed with
   * the editor's own schema, and only touches the note when accepted; walking
   * away from an answer asks before throwing it away.
   *
   * Requests go to the backend's `POST /v1/ai/write` (streamed through
   * `server/api/v1/ai/write.post.ts`), which runs them through the LiteLLM
   * proxy on one model for every plan and meters them per account. Answers
   * are plain text read into editor nodes by `utils/aiText` — never HTML.
   */
  const props = defineProps({
    editor: { type: Object, default: null },
    open: { type: Boolean, default: false },
    /** 'edit' works on the selection, 'write' writes at the caret. */
    mode: { type: String, default: 'edit' },
  })

  const emit = defineEmits(['close'])

  const { t, locale } = useI18n()
  const store = useStore()

  const TONES = ['professional', 'casual', 'friendly', 'confident', 'direct']
  const LANGUAGE_CODES = ['en', 'es', 'fr', 'de', 'it', 'pt', 'ca', 'nl', 'ja', 'ko', 'zh']
  const DRAFTS = [
    { kind: 'brainstorm', icon: 'i-lucide-lightbulb' },
    { kind: 'outline', icon: 'i-lucide-list-tree' },
    { kind: 'blog', icon: 'i-lucide-newspaper' },
    { kind: 'email', icon: 'i-lucide-mail' },
    { kind: 'social', icon: 'i-lucide-message-circle' },
    { kind: 'agenda', icon: 'i-lucide-calendar-clock' },
    { kind: 'pros_cons', icon: 'i-lucide-scale' },
    { kind: 'todo', icon: 'i-lucide-list-todo' },
    { kind: 'essay', icon: 'i-lucide-file-text' },
    { kind: 'story', icon: 'i-lucide-book-open' },
    { kind: 'poem', icon: 'i-lucide-feather' },
  ]
  // Answers that are about the text rather than a new version of it go
  // under it by default; rewrites replace it.
  const GOES_BELOW = ['explain', 'summarize', 'action_items', 'continue']

  const PANEL_WIDTH = 432
  const GAP = 10

  const panel = ref(null)
  const input = ref(null)
  const actions = ref(null)
  const answer = ref(null)
  const preview = ref(null)

  const phase = ref('menu') // 'menu' | 'streaming' | 'result' | 'error'
  const submenu = ref(null) // { title, options: [{ id, label, onSelect }] }
  const draftKind = ref(null)
  const prompt = ref('')
  const result = ref('')
  const resultAction = ref(null)
  const errorKind = ref(null) // 'quota' | 'other'
  const errorMessage = ref('')
  const lastRequest = ref(null)
  const confirmDiscard = ref(false)
  const position = ref({})

  const usage = sharedUsage
  let controller = null

  /**
   * One count for the whole app: an answer's usage also updates the usage
   * card in Settings (entitlements' `usage.ai`), and the card's figure is
   * where the panel starts when it is already loaded.
   */
  function setUsage(next) {
    if (!next) return
    sharedUsage.value = next
    if (store.usage) {
      store.usage = {
        ...store.usage,
        ai: { used: next.used, limit: next.limit, remaining: next.remaining, unlimited: false, exceeded: next.remaining <= 0 },
      }
    }
  }

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  const modKey = isMac ? '⌘' : 'Ctrl+'

  const showUpgrade = computed(() => usage.value?.tier === 'free')
  const formatCount = (value) => Number(value || 0).toLocaleString(locale.value)
  const showAnswer = computed(() => phase.value === 'result' || (phase.value === 'streaming' && !!result.value))
  const hasUnkeptAnswer = computed(() => (phase.value === 'result' || phase.value === 'streaming') && !!result.value)

  const placeholder = computed(() => {
    if (draftKind.value) return t('editor.ai.placeholder_topic')
    if (phase.value === 'result') return t('editor.ai.placeholder_refine')
    return props.mode === 'edit' ? t('editor.ai.placeholder_edit') : t('editor.ai.placeholder_write')
  })

  const languages = computed(() => {
    const local = safeDisplayNames(locale.value)
    const english = safeDisplayNames('en')
    return LANGUAGE_CODES.map((code) => ({
      code,
      english: english?.of(code) || code,
      label: capitalise(local?.of(code) || english?.of(code) || code),
    }))
  })

  function safeDisplayNames(lang) {
    try {
      return new Intl.DisplayNames([lang], { type: 'language' })
    } catch {
      return null
    }
  }

  const capitalise = (value) => value.charAt(0).toLocaleUpperCase() + value.slice(1)

  // ── What the AI works on ──────────────────────────────────────────────

  function target() {
    const editor = props.editor
    if (!editor) return { from: 0, to: 0 }
    return getAiTarget(editor.state) || { from: editor.state.selection.from, to: editor.state.selection.to }
  }

  const textBetween = (from, to) => props.editor.state.doc.textBetween(from, to, '\n', ' ')

  function noteText() {
    const doc = props.editor.state.doc
    return doc.textBetween(0, doc.content.size, '\n', ' ').trim()
  }

  const tail = (text, max) => (text.length > max ? text.slice(text.length - max) : text)

  /** The body for one action, from the tracked range. */
  function payload(action, extra = {}) {
    const { from, to } = target()
    const { maxInputChars, maxContextChars } = sharedLimits.value
    const before = tail(textBetween(0, from), maxContextChars)

    if (props.mode === 'edit') {
      if (action === 'continue') return { action, text: tail(textBetween(0, to), maxInputChars) }
      return { action, text: textBetween(from, to), context: before, ...extra }
    }
    // Writing at the caret: "from the note" actions read the whole note.
    switch (action) {
      case 'continue':
        return { action, text: tail(textBetween(0, from), maxInputChars) }
      case 'summarize':
      case 'action_items':
      case 'explain':
      case 'translate':
        return { action, text: noteText().slice(0, maxInputChars), ...extra }
      case 'draft':
        return { action, text: '', ...extra }
      default:
        // A question is answered from the note, so it gets all of it.
        return { action, text: '', context: tail(noteText(), maxContextChars), ...extra }
    }
  }

  const hasTextBefore = () => !!props.editor && textBetween(0, target().from).trim().length > 0

  function item(id, icon, onSelect, extra = {}) {
    return { id, icon, onSelect, label: t(`editor.ai.actions.${id}`), ...extra }
  }

  const toneMenu = () => ({
    title: t('editor.ai.actions.tone'),
    options: TONES.map((tone) => ({ id: tone, label: t(`editor.ai.tones.${tone}`), onSelect: () => run('tone', { tone }) })),
  })

  const translateMenu = () => ({
    title: t('editor.ai.actions.translate'),
    options: languages.value.map((language) => ({
      id: language.code,
      label: language.label,
      onSelect: () => run('translate', { language: language.english }),
    })),
  })

  /** Notion's menu, in Notion's groups. */
  const groups = computed(() => {
    if (props.mode === 'edit') {
      return [
        {
          id: 'edit',
          items: [
            item('improve', 'i-lucide-wand-sparkles', () => run('improve')),
            item('fix', 'i-lucide-spell-check', () => run('fix')),
            item('shorter', 'i-lucide-minimize-2', () => run('shorter')),
            item('longer', 'i-lucide-maximize-2', () => run('longer')),
            item('simplify', 'i-lucide-feather', () => run('simplify')),
            item('tone', 'i-lucide-audio-lines', () => setSubmenu(toneMenu()), { submenu: true }),
          ],
        },
        {
          id: 'generate',
          items: [
            item('summarize', 'i-lucide-scroll-text', () => run('summarize')),
            item('explain', 'i-lucide-message-circle-question', () => run('explain')),
            item('action_items', 'i-lucide-list-checks', () => run('action_items')),
            item('translate', 'i-lucide-languages', () => setSubmenu(translateMenu()), { submenu: true }),
            item('bullets', 'i-lucide-list', () => run('bullets')),
            item('continue', 'i-lucide-pen-line', () => run('continue')),
          ],
        },
      ]
    }
    const empty = !props.editor || !noteText()
    return [
      {
        id: 'write',
        items: [item('continue', 'i-lucide-pen-line', () => run('continue'), { disabled: !hasTextBefore() })],
      },
      {
        id: 'note',
        items: [
          item('summarize_note', 'i-lucide-scroll-text', () => run('summarize'), { disabled: empty }),
          item('action_items_note', 'i-lucide-list-checks', () => run('action_items'), { disabled: empty }),
          item('explain_note', 'i-lucide-message-circle-question', () => run('explain'), { disabled: empty }),
          item('translate_note', 'i-lucide-languages', () => setSubmenu(translateMenu()), { submenu: true, disabled: empty }),
        ],
      },
      {
        id: 'draft',
        items: DRAFTS.map(({ kind, icon }) => ({
          id: `draft_${kind}`,
          icon,
          label: t(`editor.ai.drafts.${kind}`) + '…',
          onSelect: () => chooseDraft(kind),
        })),
      },
    ]
  })

  /** Typing narrows the menu, as in Notion; with nothing left, Enter asks. */
  const visibleGroups = computed(() => {
    const query = prompt.value.trim().toLocaleLowerCase()
    if (!query) return groups.value
    return groups.value
      .map((group) => ({ ...group, items: group.items.filter((entry) => entry.label.toLocaleLowerCase().includes(query)) }))
      .filter((group) => group.items.length)
  })

  /** What can be done with an answer. */
  const resultActions = computed(() => {
    const list = []
    if (props.mode === 'edit') {
      const below = GOES_BELOW.includes(resultAction.value)
      const replace = { id: 'replace', icon: 'i-lucide-check', label: t('editor.ai.result.replace'), onSelect: () => apply('replace') }
      const insertBelow = { id: 'below', icon: 'i-lucide-between-horizontal-start', label: t('editor.ai.result.insert_below'), onSelect: () => apply('below') }
      if (below) list.push({ ...insertBelow, primary: true }, replace)
      else list.push({ ...replace, primary: true }, insertBelow)
    } else {
      list.push({ id: 'insert', icon: 'i-lucide-between-horizontal-start', label: t('editor.ai.result.insert'), primary: true, onSelect: () => apply('insert') })
    }
    list.push(
      { id: 'continue', icon: 'i-lucide-pen-line', label: t('editor.ai.actions.continue'), onSelect: () => followUp('continue') },
      { id: 'longer', icon: 'i-lucide-maximize-2', label: t('editor.ai.actions.longer'), onSelect: () => followUp('longer') },
      { id: 'shorter', icon: 'i-lucide-minimize-2', label: t('editor.ai.actions.shorter'), onSelect: () => followUp('shorter') },
      { id: 'retry', icon: 'i-lucide-refresh-cw', label: t('editor.ai.result.retry'), onSelect: retry },
      { id: 'discard', icon: 'i-lucide-x', label: t('editor.ai.result.discard'), onSelect: () => close() },
    )
    return list
  })

  function chooseDraft(kind) {
    draftKind.value = kind
    prompt.value = ''
    nextTick(() => {
      input.value?.focus()
      reposition()
    })
  }

  function clearDraft() {
    draftKind.value = null
    nextTick(() => {
      input.value?.focus()
      reposition()
    })
  }

  function onBackspace(event) {
    // Backspace in an empty field takes the template chip off, as in Notion.
    if (draftKind.value && !prompt.value && event.target.selectionStart === 0) {
      event.preventDefault()
      clearDraft()
    }
  }

  function setSubmenu(menu) {
    submenu.value = menu
    nextTick(() => {
      reposition()
      focusAction(menu ? 1 : 0)
    })
  }

  // ── Requests ──────────────────────────────────────────────────────────

  function submitPrompt() {
    const text = prompt.value.trim()
    if (!text) return
    if (draftKind.value) return send(payload('draft', { kind: draftKind.value, prompt: text }), 'draft')
    if (phase.value === 'result') {
      // Refining an answer: the instruction applies to the answer.
      return send({ action: 'ask', prompt: text, text: result.value, context: tail(textBetween(0, target().from), sharedLimits.value.maxContextChars) }, resultAction.value || 'ask')
    }
    send(payload('ask', { prompt: text }), 'ask')
  }

  function run(action, extra = {}) {
    send(payload(action, extra), action)
  }

  /** Works on the answer itself: "continue" adds to it, the rest rewrite it. */
  function followUp(action) {
    const body = { action, text: result.value }
    send(body, resultAction.value, { append: action === 'continue' })
  }

  function retry() {
    if (lastRequest.value) send(lastRequest.value.body, lastRequest.value.action, { append: lastRequest.value.append })
  }

  let renderFrame = 0
  function schedulePreview() {
    if (renderFrame) return
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0
      renderPreview()
      // Follow the end of the answer while it is being written.
      if (answer.value) answer.value.scrollTop = answer.value.scrollHeight
      reposition()
    })
  }

  async function send(body, action, { append = false } = {}) {
    if (!props.editor) return
    controller?.abort()
    controller = new AbortController()
    const signal = controller.signal

    const base = append && result.value ? result.value.trimEnd() + '\n\n' : ''
    lastRequest.value = { body, action, append }
    resultAction.value = action
    result.value = base
    phase.value = 'streaming'
    submenu.value = null
    confirmDiscard.value = false
    errorKind.value = null
    prompt.value = ''
    nextTick(() => {
      reposition()
      if (base) schedulePreview()
    })

    let raw = ''
    try {
      const response = await fetch('/api/v1/ai/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body: JSON.stringify({ ...body, stream: true }),
        signal,
      })
      if (!response.ok) {
        throw { data: await response.json().catch(() => ({})) }
      }

      if (!(response.headers.get('Content-Type') || '').includes('ndjson')) {
        const json = await response.json()
        return finish(base + (json.text || ''), json.usage)
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let newline
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          if (!line) continue
          const event = JSON.parse(line)
          if (event.type === 'delta') {
            raw += event.text
            result.value = base + cleanPartialAiText(raw)
            schedulePreview()
          } else if (event.type === 'done') {
            return finish(base + event.text, event.usage)
          } else if (event.type === 'error') {
            throw { data: { statusMessage: event.message } }
          }
        }
      }
      // The stream closed without saying it was done: keep what arrived.
      if (raw.trim()) finish(base + cleanPartialAiText(raw))
      else throw { data: {} }
    } catch (error) {
      if (signal.aborted) return
      showError(error)
    }
  }

  async function finish(text, newUsage) {
    result.value = text
    if (newUsage) setUsage(newUsage)
    phase.value = 'result'
    await nextTick()
    renderPreview()
    reposition()
    input.value?.focus()
  }

  function stop() {
    controller?.abort()
    controller = null
    // Keep whatever had been written, as Notion does.
    phase.value = result.value.trim() ? 'result' : 'menu'
    nextTick(() => {
      if (phase.value === 'result') renderPreview()
      reposition()
      input.value?.focus()
    })
  }

  function showError(error) {
    const data = error?.data || {}
    const inner = data.data || {}
    const isQuota = [inner.errorType, data.errorType].includes('UsageError')
    if (inner.usage) setUsage(inner.usage)
    else if (isQuota && usage.value) setUsage({ ...usage.value, used: usage.value.limit, remaining: 0 })

    errorKind.value = isQuota ? 'quota' : 'other'
    errorMessage.value = data.statusMessage || data.message || t('editor.ai.errors.generic')
    phase.value = 'error'
    nextTick(() => {
      reposition()
      focusAction(0)
    })
  }

  function upgrade() {
    if (!showUpgrade.value) return
    close()
    store.showUpgradeModal = true
  }

  async function loadUsage() {
    // Entitlements already carry this month's count; start from it.
    const fromEntitlements = store.usage?.ai
    if (fromEntitlements && !sharedUsage.value) {
      sharedUsage.value = { ...fromEntitlements, tier: store.userPlan?.isPaid ? 'plus' : 'free' }
    }
    if (usageRequested) return
    usageRequested = true
    try {
      const response = await $fetch('/api/v1/ai/usage')
      if (response?.usage) sharedUsage.value = response.usage
      if (response?.limits) sharedLimits.value = { ...sharedLimits.value, ...response.limits }
    } catch {
      usageRequested = false
    }
  }

  // ── Answer ────────────────────────────────────────────────────────────

  /**
   * Draws the answer with the editor's own schema, so the preview looks like
   * what will land in the note. Built as DOM nodes from JSON — the answer is
   * never parsed as HTML.
   */
  function renderPreview() {
    const editor = props.editor
    if (!preview.value || !editor) return
    let fragment
    try {
      const doc = editor.schema.nodeFromJSON({ type: 'doc', content: aiTextToBlocks(result.value) })
      fragment = DOMSerializer.fromSchema(editor.schema).serializeFragment(doc.content)
    } catch {
      fragment = document.createTextNode(result.value)
    }
    preview.value.replaceChildren(fragment)
  }

  function apply(where) {
    const editor = props.editor
    if (!editor || !result.value.trim()) return
    const { from, to } = target()
    const { doc } = editor.state
    const chain = editor.chain().focus()

    if (where === 'replace') {
      chain.insertContentAt({ from, to }, keepEdgeSpaces(aiTextToContent(result.value), textBetween(from, to)))
    } else if (where === 'below') {
      const $to = doc.resolve(to)
      const pos = $to.depth > 0 ? $to.after(1) : to
      chain.insertContentAt(pos, aiTextToBlocks(result.value))
    } else {
      // Writing at the caret: an empty line is taken over, otherwise the
      // answer goes in where the caret is.
      const $pos = doc.resolve(from)
      const emptyLine = $pos.depth > 0 && $pos.parent.isTextblock && $pos.parent.content.size === 0
      if (emptyLine) chain.insertContentAt({ from: $pos.before(), to: $pos.after() }, aiTextToBlocks(result.value))
      else chain.insertContentAt(from, aiTextToContent(result.value))
    }

    chain.clearAiTarget().run()
    reset()
    emit('close')
  }

  /**
   * A selection that took a word's trailing space with it has to give it
   * back: models trim their answers, and "shorter.as the" is the result.
   * Only for inline answers — blocks bring their own boundaries.
   */
  function keepEdgeSpaces(content, original) {
    const isInline = content.length && content.every((node) => node.type === 'text')
    if (!isInline) return content
    const lead = /^\s/.test(original) ? ' ' : ''
    const trail = /\s$/.test(original) ? ' ' : ''
    const nodes = content.map((node) => ({ ...node }))
    if (lead && !/^\s/.test(nodes[0].text)) nodes[0].text = lead + nodes[0].text
    const last = nodes[nodes.length - 1]
    if (trail && !/\s$/.test(last.text)) last.text = last.text + trail
    return nodes
  }

  // ── Open, close, place ────────────────────────────────────────────────

  function reset() {
    controller?.abort()
    controller = null
    cancelAnimationFrame(renderFrame)
    renderFrame = 0
    phase.value = 'menu'
    submenu.value = null
    draftKind.value = null
    prompt.value = ''
    result.value = ''
    resultAction.value = null
    errorKind.value = null
    errorMessage.value = ''
    lastRequest.value = null
    confirmDiscard.value = false
  }

  /** Closes the panel. The note is left as it was unless an answer was applied. */
  function close(refocus = true) {
    reset()
    if (props.editor && !props.editor.isDestroyed) {
      const chain = props.editor.chain()
      if (refocus) chain.focus()
      chain.clearAiTarget().run()
    }
    emit('close')
  }

  /** Close, unless that would throw away an answer — then ask first. */
  function requestClose(refocus = true) {
    if (hasUnkeptAnswer.value && !confirmDiscard.value) {
      if (phase.value === 'streaming') stop()
      confirmDiscard.value = true
      nextTick(() => {
        reposition()
        focusAction(0)
      })
      return
    }
    close(refocus)
  }

  function keepAnswer() {
    confirmDiscard.value = false
    nextTick(() => {
      reposition()
      input.value?.focus()
    })
  }

  function reposition() {
    const editor = props.editor
    if (!props.open || !editor || editor.isDestroyed) return
    const { from, to } = target()
    let start, end
    try {
      start = editor.view.coordsAtPos(from)
      end = editor.view.coordsAtPos(to)
    } catch {
      return
    }
    const width = Math.min(PANEL_WIDTH, window.innerWidth - GAP * 2)
    const height = panel.value?.offsetHeight || 360
    const left = Math.min(Math.max(GAP, start.left - 12), window.innerWidth - width - GAP)
    const roomBelow = window.innerHeight - end.bottom
    const above = roomBelow < height + GAP && start.top > roomBelow

    position.value = above
      ? { left: `${left}px`, width: `${width}px`, bottom: `${window.innerHeight - start.top + GAP}px` }
      : { left: `${left}px`, width: `${width}px`, top: `${end.bottom + GAP}px` }
  }

  let frame = 0
  const onViewportChange = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(reposition)
  }

  const onOutsidePointer = (event) => {
    if (!panel.value || panel.value.contains(event.target)) return
    // Clicking back into the note dismisses — after asking, if there is an
    // answer that would be lost.
    if (hasUnkeptAnswer.value && !confirmDiscard.value) {
      event.preventDefault()
      event.stopPropagation()
    }
    requestClose(false)
  }

  function focusAction(index) {
    const buttons = actionButtons()
    if (buttons.length) buttons[Math.max(0, Math.min(index, buttons.length - 1))].focus()
  }

  const actionButtons = () => Array.from(actions.value?.querySelectorAll('.wb-ai__action:not(:disabled)') || [])

  function onKeydown(event) {
    if (event.key === 'Escape') {
      // Keep the bookmark modal (a document listener) from closing too.
      event.preventDefault()
      event.stopPropagation()
      if (confirmDiscard.value) keepAnswer()
      else if (submenu.value) setSubmenu(null)
      else if (draftKind.value) clearDraft()
      else requestClose()
      return
    }

    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && phase.value === 'result') {
      event.preventDefault()
      resultActions.value.find((entry) => entry.primary)?.onSelect()
      return
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const buttons = actionButtons()
      const index = buttons.indexOf(document.activeElement)
      if (index === -1) return
      event.preventDefault()
      if (event.key === 'ArrowUp' && index === 0) input.value?.focus()
      else focusAction(index + (event.key === 'ArrowDown' ? 1 : -1))
    }
  }

  watch(() => props.open, async (open) => {
    if (open) {
      reset()
      loadUsage()
      await nextTick()
      reposition()
      // Measured once rendered, so the flip above/below uses the real height.
      requestAnimationFrame(reposition)
      input.value?.focus()
      window.addEventListener('resize', onViewportChange)
      window.addEventListener('scroll', onViewportChange, true)
      document.addEventListener('mousedown', onOutsidePointer, true)
    } else {
      teardown()
    }
  })

  // Narrowing the menu changes its height.
  watch(prompt, () => nextTick(reposition))

  function teardown() {
    window.removeEventListener('resize', onViewportChange)
    window.removeEventListener('scroll', onViewportChange, true)
    document.removeEventListener('mousedown', onOutsidePointer, true)
    cancelAnimationFrame(frame)
  }

  onBeforeUnmount(() => {
    controller?.abort()
    cancelAnimationFrame(renderFrame)
    teardown()
  })
</script>

<style>
@reference "../assets/css/tailwind.css";

/* Same material as the formatting bubble: frosted, neutral, no tint. */
.wb-ai {
  --wb-ai-ease: cubic-bezier(0.34, 1.56, 0.64, 1);

  /* More solid than the small toolbar: this holds text to read, so what's
     behind it may soften but must not show through. */
  @apply fixed z-[75] flex flex-col overflow-hidden rounded-[1.375rem]
         bg-white/90 dark:bg-neutral-900/90
         text-neutral-800 dark:text-neutral-100;
  -webkit-backdrop-filter: blur(40px);
  backdrop-filter: blur(40px);
  box-shadow:
    0 0 0 0.5px rgb(0 0 0 / 0.08),
    0 2px 4px rgb(0 0 0 / 0.04),
    0 16px 40px -8px rgb(0 0 0 / 0.2),
    inset 0 0.5px 0 rgb(255 255 255 / 0.7);
  animation: wb-ai-in 280ms var(--wb-ai-ease);
  transform-origin: top left;
}

.dark .wb-ai {
  box-shadow:
    0 0 0 0.5px rgb(255 255 255 / 0.12),
    0 2px 4px rgb(0 0 0 / 0.3),
    0 18px 44px -8px rgb(0 0 0 / 0.6),
    inset 0 0.5px 0 rgb(255 255 255 / 0.08);
}

@keyframes wb-ai-in {
  from { opacity: 0; transform: translateY(-4px) scale(0.94); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-ai { animation: none; }
  .wb-ai__spark.is-busy { animation: none; }
}

/* ── Prompt ── */
.wb-ai__prompt {
  @apply m-1.5 flex items-center gap-1 rounded-full pl-1.5 pr-1
         bg-neutral-900/[0.05] dark:bg-white/[0.07];
}

.wb-ai__spark {
  @apply flex size-8 shrink-0 items-center justify-center rounded-full
         text-[1.05rem] text-neutral-900 dark:text-white;

  &.is-busy {
    animation: wb-ai-pulse 1.1s ease-in-out infinite;
  }
}

@keyframes wb-ai-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.86); }
}

.wb-ai__input {
  @apply h-10 min-w-0 flex-1 bg-transparent text-[0.95rem] outline-none
         text-neutral-900 placeholder:text-neutral-500
         dark:text-neutral-50 dark:placeholder:text-neutral-400
         disabled:placeholder:text-neutral-500;
}

.wb-ai__prompt.is-busy .wb-ai__input::placeholder {
  background: linear-gradient(90deg, currentColor 0%, rgb(163 163 163 / 0.35) 50%, currentColor 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: wb-ai-shimmer 1.4s linear infinite;
}

@keyframes wb-ai-shimmer {
  from { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

.wb-ai__send {
  @apply flex size-8 shrink-0 items-center justify-center rounded-full
         bg-neutral-900 text-white dark:bg-white dark:text-neutral-900
         disabled:opacity-25;
  transition: transform 220ms var(--wb-ai-ease), opacity 150ms ease;

  &:active:not(:disabled) { transform: scale(0.88); }
}

.wb-ai__send--stop {
  @apply text-[0.7rem];
}

/* ── Answer ── */
.wb-ai__result {
  @apply max-h-72 overflow-y-auto px-4 pt-3.5 pb-1;
}

.wb-ai__preview {
  @apply text-[0.95rem] leading-relaxed text-neutral-900 dark:text-neutral-50 select-text;

  > * + * { @apply mt-2; }
  h1, h2, h3 { @apply font-semibold leading-snug; }
  h1 { @apply text-xl; }
  h2 { @apply text-lg; }
  h3 { @apply text-base; }
  ul { @apply list-disc pl-5; }
  ol { @apply list-decimal pl-5; }
  li + li { @apply mt-1; }
  blockquote { @apply border-l-2 border-neutral-300 pl-3 text-neutral-600 dark:border-neutral-600 dark:text-neutral-300; }
  pre { @apply overflow-x-auto rounded-xl bg-neutral-900/[0.05] p-3 text-xs dark:bg-white/[0.07]; }
  code { @apply rounded bg-neutral-900/[0.06] px-1 text-[0.85em] dark:bg-white/10; }
  pre code { @apply bg-transparent p-0; }
}

.wb-ai__error {
  @apply flex items-start gap-2.5 px-4 pt-3.5 pb-1 text-sm;

  > .iconify { @apply mt-0.5 text-neutral-500; }
}

.wb-ai__error-title {
  @apply font-medium text-neutral-900 dark:text-neutral-50;
}

.wb-ai__error-text {
  @apply mt-0.5 text-neutral-500 dark:text-neutral-400;
}

/* ── Actions ── */
.wb-ai__actions {
  @apply flex max-h-80 flex-col gap-px overflow-y-auto px-1.5 pb-1;
}

.wb-ai__action {
  @apply flex w-full items-center gap-2.5 rounded-xl px-2.5 py-[0.4rem] text-left text-sm
         text-neutral-800 dark:text-neutral-100
         hover:bg-neutral-900/[0.06] dark:hover:bg-white/10
         focus-visible:bg-neutral-900/[0.06] dark:focus-visible:bg-white/10
         outline-none disabled:opacity-35 disabled:pointer-events-none;
  transition: background-color 120ms ease, transform 200ms var(--wb-ai-ease);

  > .iconify { @apply shrink-0 text-[1.05rem] text-neutral-500 dark:text-neutral-400; }
  &:active { transform: scale(0.98); }
}

.wb-ai__action--primary {
  @apply font-semibold;

  > .iconify { @apply text-neutral-900 dark:text-white; }
}

.wb-ai__action--back {
  @apply font-semibold;
}

.wb-ai__action-pad {
  @apply w-[1.05rem] shrink-0;
}

.wb-ai__chevron {
  @apply ml-auto text-sm opacity-60;
}

.wb-ai__kbd {
  @apply ml-auto font-sans text-xs text-neutral-400 dark:text-neutral-500;
}

/* ── Footer ── */
.wb-ai__footer {
  @apply flex items-center justify-between gap-3 border-t border-neutral-900/[0.06] px-4 py-2
         text-[11px] text-neutral-500 dark:border-white/10 dark:text-neutral-400;
}

.wb-ai__usage {
  @apply shrink-0 rounded-full px-2 py-0.5 font-medium tabular-nums
         enabled:hover:bg-neutral-900/[0.06] dark:enabled:hover:bg-white/10;

  &.is-low { @apply text-neutral-900 dark:text-white; }
}

/* The text the panel is working on, kept visible while focus is in the
   panel. Neutral, like the rest of the AI chrome. */
.wb-ai-target {
  @apply rounded-[3px] bg-neutral-900/10 dark:bg-white/15;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

/* ── Notion-style groups, chip, hints ── */
.wb-ai__group + .wb-ai__group {
  @apply mt-1;
}

.wb-ai__group-heading {
  @apply px-2.5 pt-2 pb-1 text-[11px] font-medium text-neutral-500 dark:text-neutral-400;
}

.wb-ai__chip {
  @apply inline-flex shrink-0 items-center gap-0.5 rounded-full py-0.5 pl-2.5 pr-1 text-xs font-semibold
         bg-neutral-900 text-white dark:bg-white dark:text-neutral-900;
}

.wb-ai__chip-x {
  @apply flex size-4 items-center justify-center rounded-full text-[0.7rem] opacity-70 hover:opacity-100;
}

.wb-ai__hint,
.wb-ai__confirm {
  @apply px-2.5 py-2 text-sm text-neutral-500 dark:text-neutral-400;
}

.wb-ai__confirm {
  @apply font-medium text-neutral-900 dark:text-neutral-50;
}

.wb-ai__action--danger {
  @apply text-red-600 dark:text-red-400;

  > .iconify { @apply text-red-500 dark:text-red-400; }
}

/* A caret at the end of an answer still being written. */
.wb-ai__preview.is-streaming > :last-child::after {
  content: '';
  display: inline-block;
  width: 0.5em;
  height: 1.05em;
  margin-left: 2px;
  vertical-align: -0.15em;
  border-radius: 2px;
  background: currentColor;
  opacity: 0.55;
  animation: wb-ai-caret 0.9s steps(2, start) infinite;
}

.wb-ai__preview ul[data-type='taskList'] {
  @apply list-none pl-0;

  li { @apply flex items-start gap-2; }
  li > label { @apply mt-[0.3em] shrink-0; }
  /* The browser's own checkbox is blue; keep the panel neutral. */
  input { @apply pointer-events-none; accent-color: currentColor; }
}

@keyframes wb-ai-caret {
  to { visibility: hidden; }
}
</style>
