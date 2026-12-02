<template>
  <div class="min-h-screen">
    <LandingNavBar :isLandingPage="false" />

    <main class="blog-page">
      <header class="mb-10">
        <h1 class="text-4xl font-black mb-2">{{ $t('blog.title') }}</h1>
        <p class="opacity-70">{{ $t('blog.subtitle') }}</p>
      </header>

      <p v-if="!posts.length" class="opacity-60">{{ $t('blog.empty') }}</p>

      <ul class="flex flex-col gap-4">
        <li v-for="post in posts" :key="post.id">
          <NuxtLink :to="`/blog/${post.slug}`" class="blog-card">
            <img v-if="post.coverImageUrl" :src="post.coverImageUrl" :alt="post.coverImageAlt || ''" class="blog-card-cover" loading="lazy">
            <div class="flex flex-col gap-1 p-5">
              <small class="opacity-60">
                {{ getDate(post.publishedAt, { showYear: true }) }}
                <template v-if="post.readingMinutes"> · {{ $t('blog.min_read', { minutes: post.readingMinutes }) }}</template>
              </small>
              <h2 class="text-xl font-bold">{{ post.title }}</h2>
              <p v-if="post.excerpt" class="opacity-70 text-sm">{{ post.excerpt }}</p>
            </div>
          </NuxtLink>
        </li>
      </ul>
    </main>
  </div>
</template>

<script setup>
import { useStore } from '~/stores/myStore'

const { getDate } = useStore()
// Posts are written and hosted on HelpBites; this lists the published ones.
const { t } = useI18n()
const { host, publicKey, configured } = useFeedbackApi()

const { data } = await useAsyncData('blog-posts', () =>
  configured
    ? $fetch(`${host}/v1/blog`, { query: { pk: publicKey, limit: 50 } }).catch(() => ({ posts: [] }))
    : Promise.resolve({ posts: [] })
)
const posts = computed(() => data.value?.posts || [])

useHead({ title: () => `WebBites - ${t('blog.title')}` })
useSeoMeta({ description: () => t('blog.subtitle') })
</script>

<style scoped>
.blog-page {
  max-width: 46rem;
  margin: 0 auto;
  padding: 8rem 1.25rem 4rem;
}
.blog-card {
  display: block;
  overflow: hidden;
  border-radius: 1rem;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.blog-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.08);
}
.blog-card-cover {
  width: 100%;
  aspect-ratio: 2 / 1;
  object-fit: cover;
}
</style>
