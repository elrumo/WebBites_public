<template>
  <div class="flex flex-col gap-5">
    <h2 class="text-xl font-semibold">Reading libraries</h2>
    <p class="text-sm text-muted">
      Connect AniList to sync linked books and manga in both directions. Each
      Sync imports new entries and updates reading status, progress and rating.
      Deletions are kept separate.
    </p>
    <p v-if="error" role="alert" class="text-sm text-red-500">{{ error }}</p>
    <p v-if="message" aria-live="polite" class="text-sm">{{ message }}</p>
    <div class="rounded-xl border border-default p-4 flex flex-col gap-3">
      <h3 class="font-semibold">
        AniList
        <span v-if="status?.anilist?.connected"
          >· {{ status.anilist.name }}</span
        >
      </h3>
      <p v-if="status && !status.anilist.configured" class="text-sm text-muted">
        AniList connections are not enabled on this server yet.
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton
          v-if="!status?.anilist?.connected"
          :disabled="!status?.anilist?.configured || busy"
          @click="connect"
          >Connect AniList</UButton
        >
        <template v-else>
          <UButton :loading="busy" @click="sync">Sync both ways</UButton>
          <UButton variant="soft" :disabled="busy" @click="connect"
            >Reconnect</UButton
          >
          <UButton variant="ghost" :disabled="busy" @click="disconnect"
            >Disconnect</UButton
          >
        </template>
        <UButton variant="ghost" :disabled="busy" @click="load"
          >Refresh connection</UButton
        >
      </div>
      <div
        v-for="conflict in conflicts"
        :key="conflict.id"
        class="rounded-lg bg-neutral-500/10 p-3 text-sm"
      >
        <p class="font-semibold">{{ conflict.title }}</p>
        <p>
          WebBites: {{ conflict.local.status }} ·
          {{ conflict.local.progress }} · ★ {{ conflict.local.score }}/10
        </p>
        <p>
          AniList: {{ conflict.remote.status }} ·
          {{ conflict.remote.progress }} · ★ {{ conflict.remote.score }}/10
        </p>
        <div class="mt-2 flex gap-2">
          <UButton
            size="xs"
            :disabled="busy"
            @click="resolve(conflict, 'local')"
            >Keep WebBites</UButton
          ><UButton
            size="xs"
            variant="soft"
            :disabled="busy"
            @click="resolve(conflict, 'remote')"
            >Use AniList</UButton
          >
        </div>
      </div>
    </div>
    <div class="rounded-xl border border-default p-4 flex flex-col gap-3">
      <h3 class="font-semibold">Goodreads and Fable</h3>
      <p class="text-sm text-muted">
        Manual file exchange is available. Automatic account sync is not
        connected for these services. Existing WebBites entries are preserved
        when you import a file again.
      </p>
      <USelect
        v-model="provider"
        :items="['goodreads', 'fable']"
        aria-label="Source service"
      />
      <input
        type="file"
        accept=".csv,text/csv"
        :disabled="busy"
        aria-label="Import a reading library CSV"
        @change="importCSV"
      />
      <p class="text-xs text-muted">
        CSV needs Title and a source URL, Goodreads Book Id or ISBN. Fable files
        can use URL/ISBN and Status columns. Export is Goodreads-format CSV; use
        the destination’s file-import flow where supported.
      </p>
      <UButton variant="soft" :disabled="busy" @click="exportCSV"
        >Export reading library CSV</UButton
      >
    </div>
  </div>
</template>
<script setup>
const status = ref(null),
  busy = ref(false),
  error = ref(""),
  message = ref(""),
  conflicts = ref([]),
  provider = ref("goodreads");
const call = (action, body = {}) =>
  $fetch("/api/v1/reading", { method: "POST", body: { ...body, action } });
async function perform(work) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await work();
  } catch (e) {
    error.value =
      e.data?.message ||
      e.data?.statusMessage ||
      e.message ||
      "Library operation failed.";
  } finally {
    busy.value = false;
  }
}
async function load() {
  await perform(async () => {
    status.value = await call("status");
  });
}
async function connect() {
  await perform(async () => {
    const data = await call("connect");
    window.location.assign(data.authorizeUrl);
  });
}
async function sync() {
  await perform(async () => {
    const r = await call("sync");
    conflicts.value = r.conflicts || [];
    message.value = `${r.imported} imported, ${r.pulled} updated from AniList, ${r.pushed} sent to AniList. ${r.quotaSkipped} skipped due to your bookmark limit.`;
  });
}
async function disconnect() {
  await perform(async () => {
    await call("disconnect");
    status.value = await call("status");
    conflicts.value = [];
  });
}
async function resolve(conflict, choice) {
  await perform(async () => {
    await call("resolve", { id: conflict.id, choice });
    conflicts.value = conflicts.value.filter((c) => c.id !== conflict.id);
  });
}
async function importCSV(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 2_000_000) {
    error.value = "Choose a CSV smaller than 2 MB.";
    return;
  }
  await perform(async () => {
    const r = await call("import", {
      provider: provider.value,
      csv: await file.text(),
    });
    message.value = `${r.imported} imported, ${r.existing} already saved, ${r.skipped} skipped, ${r.quotaSkipped} over your bookmark limit.`;
  });
  event.target.value = "";
}
async function exportCSV() {
  await perform(async () => {
    const r = await call("export");
    const url = URL.createObjectURL(
      new Blob([r.csv], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "webbites-reading-library.csv";
    a.click();
    URL.revokeObjectURL(url);
  });
}
onMounted(load);
</script>
