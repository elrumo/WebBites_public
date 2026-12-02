<template>
  <div class="min-h-screen">
    <LandingNavBar :isLandingPage="false" />

    <main class="blog-page">
      <NuxtLink to="/blog" class="text-link text-sm inline-flex items-center gap-1 mb-8">
        <UIcon name="i-heroicons-arrow-left" />
        {{ $t('blog.back') }}
      </NuxtLink>

      <article v-if="post">
        <header class="mb-8">
          <h1 class="text-4xl font-black mb-3">{{ post.title }}</h1>
          <small class="opacity-60">
            <template v-if="post.authorName">{{ post.authorName }} · </template>
            {{ getDate(post.publishedAt, { showYear: true }) }}
            <template v-if="post.readingMinutes"> · {{ $t('blog.min_read', { minutes: post.readingMinutes }) }}</template>
          </small>
        </header>

        <img v-if="post.coverImageUrl" :src="post.coverImageUrl" :alt="post.coverImageAlt || ''" class="w-full rounded-2xl mb-8">

        <!-- HelpBites sends bodyHtml already sanitised. -->
        <div class="blog-body" v-html="post.bodyHtml" />
      </article>
    </main>
  </div>
</template>

<script setup>
import { useStore } from '~/stores/myStore'

const { getDate } = useStore()
const route = useRoute()
const { host, publicKey, configured } = useFeedbackApi()
const slug = String(route.params.slug)

const { data: post } = await useAsyncData(`blog-${slug}`, () =>
  configured
    ? $fetch(`${host}/v1/blog/${encodeURIComponent(slug)}`, { query: { pk: publicKey } }).then(r => r.post).catch(() => null)
    : Promise.resolve(null)
)

if (!post.value) throw createError({ statusCode: 404, statusMessage: 'Post not found', fatal: true })

useHead({
  title: () => `${post.value.metaTitle || post.value.title} - WebBites`,
  link: post.value.canonicalUrl ? [{ rel: 'canonical', href: post.value.canonicalUrl }] : []
})
useSeoMeta({
  description: () => post.value.metaDescription || post.value.excerpt,
  ogTitle: () => post.value.metaTitle || post.value.title,
  ogDescription: () => post.value.metaDescription || post.value.excerpt,
  ogImage: () => post.value.ogImageUrl || post.value.coverImageUrl || undefined,
  ogType: 'article'
})
</script>

<style scoped>
.blog-page {
  max-width: 42rem;
  margin: 0 auto;
  padding: 8rem 1.25rem 4rem;
}
.blog-body {
  font-size: 1.0625rem;
  line-height: 1.75;
}
.blog-body :deep(h2) { font-size: 1.5rem; font-weight: 800; margin: 2.25rem 0 0.75rem; line-height: 1.3; }
.blog-body :deep(h3) { font-size: 1.2rem; font-weight: 700; margin: 1.75rem 0 0.5rem; }
.blog-body :deep(p) { margin: 0 0 1.15rem; }
.blog-body :deep(ul),
.blog-body :deep(ol) { margin: 0 0 1.15rem; padding-left: 1.4rem; }
.blog-body :deep(ul) { list-style: disc; }
.blog-body :deep(ol) { list-style: decimal; }
.blog-body :deep(li) { margin: 0.3rem 0; }
.blog-body :deep(a) { text-decoration: underline; text-underline-offset: 3px; }
.blog-body :deep(blockquote) { border-left: 3px solid var(--ui-border-accented); padding-left: 1rem; opacity: 0.85; margin: 0 0 1.15rem; }
.blog-body :deep(img) { border-radius: 0.75rem; margin: 1.5rem 0; }
.blog-body :deep(code) { font-size: 0.9em; padding: 0.1em 0.35em; border-radius: 0.35rem; background: var(--ui-bg-elevated); }
.blog-body :deep(pre) { overflow-x: auto; padding: 1rem; border-radius: 0.75rem; background: var(--ui-bg-elevated); margin: 0 0 1.15rem; }
.blog-body :deep(pre code) { background: none; padding: 0; }
.blog-body :deep(hr) { border-color: var(--ui-border); margin: 2rem 0; }
</style>
