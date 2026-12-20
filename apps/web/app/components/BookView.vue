<template>
  <section class="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6 sm:p-10">
    <div class="flex flex-col gap-6 sm:flex-row">
      <img v-if="book?.cover" :src="book.cover" alt="Book cover" class="max-h-80 w-40 self-start rounded-lg object-contain shadow-lg" />
      <div class="flex flex-col gap-3">
        <UIcon name="i-tabler-book" class="size-8 text-primary" />
        <h1 class="text-3xl font-semibold">{{ bookmark.siteTitle || book?.title || 'Saved book' }}</h1>
        <p v-if="book?.authors?.length" class="text-lg text-muted">{{ book.authors.join(', ') }}</p>
        <p v-if="book?.published || book?.publisher" class="text-sm text-muted">{{ [book.published, book.publisher].filter(Boolean).join(' · ') }}</p>
        <p v-if="book?.kind === 'manga'" class="font-medium">Manga<span v-if="book.chapters"> · {{ book.chapters }} chapters</span><span v-if="book.volumes"> · {{ book.volumes }} volumes</span></p>
        <p v-if="book?.pages">{{ book.pages }} pages</p>
        <p v-if="book?.isbn" class="text-sm">ISBN {{ book.isbn }}</p>
        <UButton v-if="sourceUrl" :to="sourceUrl" target="_blank" class="self-start" icon="i-tabler-external-link">Open book source</UButton>
      </div>
    </div>
    <form class="flex flex-col gap-3 rounded-xl border border-default p-4" @submit.prevent="saveReading">
      <h2 class="font-semibold">Reading status</h2>
      <USelect v-model="reading.status" :items="statuses" aria-label="Reading status" />
      <label class="text-sm">{{ book?.kind === 'manga' ? 'Chapters read' : 'Progress' }}<UInput v-model.number="reading.progress" type="number" min="0" max="100000" /></label>
      <label v-if="book?.kind === 'manga'" class="text-sm">Volumes read<UInput v-model.number="reading.volumes" type="number" min="0" max="100000" /></label>
      <label class="text-sm">Rating / 10<UInput v-model.number="reading.score" type="number" min="0" max="10" step="0.5" /></label>
      <UButton type="submit" :loading="saving" class="self-start">Save reading status</UButton>
      <p v-if="feedback" role="status" class="text-sm">{{ feedback }}</p>
      <p class="text-xs text-muted">Use Settings → Reading libraries to sync linked AniList entries or exchange Goodreads/Fable files.</p>
    </form>
    <p v-if="book?.description" class="whitespace-pre-line leading-relaxed">{{ book.description }}</p>
    <div v-if="book?.subjects?.length" class="flex flex-wrap gap-2"><UBadge v-for="subject in book.subjects" :key="subject" variant="soft">{{ subject }}</UBadge></div>
    <p v-if="!book" class="text-muted">Book details are unavailable. Open the saved source to see more.</p>
  </section>
</template>
<script setup>
const props = defineProps({ bookmark: { type: Object, required: true } })
const statuses=[{label:'Want to read',value:'PLANNING'},{label:'Reading',value:'CURRENT'},{label:'Read',value:'COMPLETED'},{label:'Paused',value:'PAUSED'},{label:'Did not finish',value:'DROPPED'},{label:'Rereading',value:'REPEATING'}]
const reading=reactive({status:'PLANNING',progress:0,volumes:0,score:0}),saving=ref(false),feedback=ref('')
watch(()=>[props.bookmark.objectId,props.bookmark.reading],()=>Object.assign(reading,{status:'PLANNING',progress:0,volumes:0,score:0},props.bookmark.reading||{}),{immediate:true})
async function saveReading(){saving.value=true;feedback.value='';try{const result=await $fetch('/api/v1/reading',{method:'POST',body:{action:'edit',id:props.bookmark.objectId,reading:{...reading,progress:Number(reading.progress),volumes:Number(reading.volumes),score:Number(reading.score)}}});props.bookmark.reading=result.reading;feedback.value='Saved.'}catch(e){feedback.value=e.data?.message||e.data?.statusMessage||'Could not save reading status.'}finally{saving.value=false}}
const book = computed(() => props.bookmark.book)
const sourceUrl = computed(() => { try { const u = new URL(book.value?.url || props.bookmark.url); return ['https:', 'http:'].includes(u.protocol) ? u.href : null } catch { return null } })
</script>
